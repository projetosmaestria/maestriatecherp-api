const b = require('../baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const parametros = require('../../../utils/parametros_cliente');
const regras = require('./regras');
const cat = require('./catalogo');
const consulta = require('./consulta');

/*
 * Exportação dos cheques recebidos no layout RGBsys (desktop: FINANCEIRO/u_LayoutChequesRGBsys.pas, menu
 * "Exportação > Layout RGBsys" da consulta de cheques, permissão 103.09).
 *
 * Arquivo CHEQUES<ddmmaa>.txt em Windows-1252 com quebra CRLF:
 *   - linha 1 (só quando não está em branco): parâmetro da empresa MSG_EXPORTACAO_DUPLICATAS;
 *   - uma linha de 264 posições por cheque (ver `linha`). PadLeft completa à esquerda e PadRight à direita, e os
 *     dois cortam o excesso guardando o começo do texto (como PadLeft/PadRight do ACBrUtil).
 *
 * Diferenças em relação ao desktop (aprovadas):
 *   - banco, agência e conta só com os números antes de completar (o desktop completava o texto como estava);
 *   - o CPF/CNPJ do cliente vai quando o nome do cliente é igual ao emitente sem diferenciar maiúsculas, acentos e
 *     espaços repetidos (o desktop comparava o texto exato); cheque sem cliente sai com CPF zero (o desktop dava erro);
 *   - nota fiscal: entre os títulos recebidos com o cheque (pela ordem do código do título), a primeira nota que tem
 *     chave de NF-e e, sem nenhuma com chave, a primeira nota encontrada (o desktop olhava só o primeiro título);
 *   - caracteres de controle do emitente viram espaço; acento decomposto (NFD) é recomposto antes da conversão.
 * Data vazia ou inválida (0000-00-00) sai como o desktop grava: 30121899, a data zero do Delphi.
 *
 * Cabeçalho (como o desktop, que usa a empresa do login): vale o parâmetro da empresa do login (a do CNPJ do login ou a
 * primeira ativa) e, só se ele estiver em branco, o primeiro parâmetro não vazio entre as empresas dos cheques (pela
 * ordem da empresa). A empresa do cheque é a do título recebido com ele; sem título, a informada no cheque e, sem ela,
 * a da conta ou do caixa de origem (a mesma regra da visibilidade por empresa).
 */

const LIMITE = 500;
const TAMANHO_LINHA = 264;
const CAMPO_LOG = 'exportacao_rgbsys';
const ROTULO_LOG = 'Exportação RGBsys';

// ---- Formatação (funções puras) ----

// Windows-1252: 0x00-0x7F e 0xA0-0xFF iguais ao Unicode; 0x80-0x9F com estes caracteres; o resto vira "?"
const CP1252_EXTRA = {
	0x20AC: 0x80, 0x201A: 0x82, 0x0192: 0x83, 0x201E: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02C6: 0x88, 0x2030: 0x89,
	0x0160: 0x8A, 0x2039: 0x8B, 0x0152: 0x8C, 0x017D: 0x8E, 0x2018: 0x91, 0x2019: 0x92, 0x201C: 0x93, 0x201D: 0x94, 0x2022: 0x95,
	0x2013: 0x96, 0x2014: 0x97, 0x02DC: 0x98, 0x2122: 0x99, 0x0161: 0x9A, 0x203A: 0x9B, 0x0153: 0x9C, 0x017E: 0x9E, 0x0178: 0x9F,
};
const byteCp1252 = (cp) => {
	if (cp < 0x80 || (cp >= 0xA0 && cp <= 0xFF)) return cp;
	return CP1252_EXTRA[cp] ?? 0x3F;
};

/** Texto → Buffer em Windows-1252 (caractere sem representação vira "?"). */
function paraWindows1252(texto) {
	return Buffer.from(Array.from(String(texto ?? '').normalize('NFC'), (ch) => byteCp1252(ch.codePointAt(0))));
}

/** Texto de um campo: cada caractere vale uma posição no arquivo (sem representação → "?"; controle → espaço). */
function textoCampo(v) {
	return Array.from(String(v ?? '').normalize('NFC'), (ch) => {
		const cp = ch.codePointAt(0);
		if (cp < 0x20 || cp === 0x7F) return ' ';
		return byteCp1252(cp) === 0x3F && ch !== '?' ? '?' : ch;
	}).join('');
}

const padLeft = (v, n, c = '0') => { const s = textoCampo(v); return s.length < n ? c.repeat(n - s.length) + s : s.slice(0, n); };
const padRight = (v, n, c = ' ') => { const s = textoCampo(v); return s.length < n ? s + c.repeat(n - s.length) : s.slice(0, n); };
const soNumeros = (v) => String(v ?? '').replace(/\D/g, '');
const centavos = (v) => Math.round(b.r2(Number(v) || 0) * 100);
// Data zero do Delphi (TDateTime 0 = 30/12/1899): o que o desktop grava com a data vazia
const DATA_ZERO_DELPHI = '30121899';
/** AAAA-MM-DD → ddmmaaaa; data vazia ou inválida → 30121899 (como o desktop). */
const ddmmaaaa = (iso) => {
	const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
	return m && m[1] > '1900' ? `${m[3]}${m[2]}${m[1]}` : DATA_ZERO_DELPHI;
};
/** Nome comparável: sem acentos, maiúsculas, sem espaços repetidos nem nas pontas. */
const nomeComparavel = (v) => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();

/** Nome do arquivo: CHEQUES<ddmmaa>.txt da data `iso` (AAAA-MM-DD). */
const nomeArquivo = (iso) => { const d = ddmmaaaa(iso || new Date().toISOString().slice(0, 10)); return `CHEQUES${d.slice(0, 4)}${d.slice(6, 8)}.txt`; };

/**
 * Linha de um cheque (264 posições). `c`: { banco, agencia, conta, numero, valor, cadastro, vencimento, alinea,
 * emitente, cliente, cliente_nome, cliente_cpf, nota: { numero, total, chave, serie } | null }.
 */
function linha(c) {
	const cpf = Number(c.cliente) > 0 && nomeComparavel(c.cliente_nome) !== '' && nomeComparavel(c.cliente_nome) === nomeComparavel(c.emitente)
		? soNumeros(c.cliente_cpf) || '0' : '0';
	const vencimento = padLeft(ddmmaaaa(c.vencimento), 10);
	const nota = c.nota || {};
	const texto = padLeft(soNumeros(c.banco), 3) // 1-3 banco
		+ padLeft(soNumeros(c.agencia), 5) // 4-8 agência
		+ padLeft(soNumeros(c.conta), 10) // 9-18 conta
		+ padLeft(String(c.numero ?? '').trim(), 6) // 19-24 número do cheque
		+ padLeft(String(centavos(c.valor)), 13) // 25-37 valor em centavos
		+ padLeft(ddmmaaaa(c.cadastro), 10) // 38-47 data de cadastro
		+ padLeft(cpf, 14) // 48-61 CPF/CNPJ
		+ 'PR' // 62-63 praça do cheque
		+ vencimento + vencimento + vencimento + vencimento // 64-103 vencimento, útil, original e útil original
		+ padLeft(String(Number(c.alinea) || 0), 3) // 104-106 código de compensação (alínea)
		+ ' '.repeat(4) + ' '.repeat(3) + ' '.repeat(33) // 107-146 dígitos do CMC7, praça de compensação e brancos
		+ padRight(String(c.emitente ?? ''), 30) // 147-176 emitente
		+ ' '.repeat(12) // 177-188 brancos
		+ padRight(String(nota.numero ?? '').trim(), 14) // 189-202 número da nota (fatura)
		+ padLeft(String(centavos(nota.total)), 15) // 203-217 valor da nota em centavos
		+ padRight(String(nota.chave ?? '').trim(), 44) // 218-261 chave da NF-e
		+ padRight(String(nota.serie ?? '').trim(), 3); // 262-264 série da nota
	return texto;
}

/** Conteúdo do arquivo (Buffer Windows-1252, CRLF): cabeçalho opcional e uma linha por cheque. */
function arquivo(cabecalho, cheques) {
	const linhas = [];
	if (String(cabecalho ?? '').trim() !== '') linhas.push(String(cabecalho).replace(/[\r\n]+/g, ' '));
	cheques.forEach((c) => linhas.push(linha(c)));
	return paraWindows1252(linhas.map((l) => `${l}\r\n`).join(''));
}

// ---- Leitura ----

const COLUNAS = () => `ch.CODIGO AS codigo, TRIM(ch.NUM_CHEQUE) AS numero, ch.SITUACAO AS situacao, ch.VALOR AS valor,
	DATE_FORMAT(${cat.data('ch.DATA_CADASTRO')}, '%Y-%m-%d') AS cadastro, DATE_FORMAT(${cat.data('ch.VENCIMENTO')}, '%Y-%m-%d') AS vencimento,
	TRIM(ch.BANCO) AS banco, TRIM(ch.AGENCIA) AS agencia, TRIM(ch.CONTA) AS conta, TRIM(ch.EMITENTE) AS emitente, ch.ALINEA AS alinea,
	ch.CLIENTE AS cliente, TRIM(cl.NOME) AS cliente_nome, TRIM(cl.CPF) AS cliente_cpf, ch.FILIAL_DEPOSITO AS filial_deposito,
	IFNULL((CASE WHEN ch.COD_CAIXA > 0
		THEN (SELECT C.FILIAL FROM ${b.FIN()}.mov_caixa M JOIN ${b.FIN()}.ct_mvto C ON C.CODIGO = M.COD_CX WHERE M.CODIGO = ch.COD_CAIXA)
		ELSE (SELECT C.FILIAL FROM ${b.FIN()}.ct_mvto C WHERE C.CODIGO = ch.CONTA_ORIGEM) END), 0) AS filial_origem`;

const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes || [mensagem]);
const descrever = (c) => `Cheque nº ${c.numero} (código ${c.codigo})`;

/**
 * Cheques pedidos: `codigos` (os selecionados, sem repetição, na ordem da seleção) ou, sem eles, `filtros` (os mesmos
 * parâmetros da grid, na ordem da grid). Até LIMITE; só das empresas liberadas (os de fora: 404) e só nas situações
 * C, X e T (as outras: 422 com a lista).
 */
async function cheques({ codigos = [], filtros = null }, acesso) {
	const lista = [...new Set(codigos.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
	if (codigos.length && !lista.length) throw erro(422, 'Nenhum cheque válido selecionado.');
	if (!lista.length && !(filtros && typeof filtros === 'object' && !Array.isArray(filtros))) {
		throw erro(422, 'Selecione os cheques ou informe os filtros da exportação.');
	}
	let linhas;
	if (lista.length) {
		if (lista.length > LIMITE) throw erro(422, `Escolha até ${LIMITE} cheques por arquivo (foram ${lista.length}). Filtre ou selecione menos cheques.`);
		linhas = await b.consultar(`SELECT ${COLUNAS()} ${cat.FROM()} WHERE ${consulta.empresasVisiveis(acesso)} AND ch.CODIGO IN (:lista)`, { lista });
		const achados = new Map(linhas.map((l) => [Number(l.codigo), l]));
		const faltam = lista.filter((n) => !achados.has(n));
		if (faltam.length) {
			throw erro(404, faltam.length === 1 ? `O cheque de código ${faltam[0]} não foi encontrado nas empresas liberadas para você.`
				: `${faltam.length} cheques não foram encontrados nas empresas liberadas para você.`, faltam.map((n) => `Cheque de código ${n} não encontrado.`));
		}
		linhas = lista.map((n) => achados.get(n));
	} else {
		const cond = consulta.condicoes(filtros, acesso);
		const [{ total }] = await b.consultar(`SELECT COUNT(*) AS total ${cat.FROM()} WHERE ${cond.where}`, cond.repl);
		if (Number(total) === 0) throw erro(422, 'Nenhum cheque com os filtros aplicados.');
		if (Number(total) > LIMITE) {
			throw erro(422, `Os filtros trazem ${Number(total).toLocaleString('pt-BR')} cheques: o arquivo do RGBsys leva até ${LIMITE} por vez. Filtre mais (por vencimento, cliente ou situação) ou selecione os cheques.`);
		}
		linhas = await b.consultar(`SELECT ${COLUNAS()} ${cat.FROM()} WHERE ${cond.where} ORDER BY ${consulta.ordem(filtros, [])}`, cond.repl);
	}
	const recusados = linhas.filter((l) => !regras.SITUACOES_RGBSYS.includes(l.situacao));
	if (recusados.length) {
		throw erro(422, `Só os cheques em carteira, em caixa ou descontados vão para o RGBsys. ${recusados.length === 1 ? 'Este cheque está' : 'Estes cheques estão'} em outra situação:`,
			recusados.map((l) => `${descrever(l)}: ${regras.SITUACOES[l.situacao] || l.situacao}`));
	}
	return linhas.map((l) => ({
		...l, codigo: Number(l.codigo), valor: b.r2(l.valor), alinea: Number(l.alinea) || 0, cliente: Number(l.cliente) || 0,
		filial_deposito: Number(l.filial_deposito) || 0, filial_origem: Number(l.filial_origem) || 0,
	}));
}

/**
 * Nota fiscal e empresa de cada cheque pelos títulos recebidos com ele (contas_cheques R/R → ct_receb.CHAVE_MVTO →
 * cad_nf): Map código → { nota, filial }. Nota: a primeira com chave de NF-e pela ordem do código do título; sem
 * nenhuma com chave, a primeira encontrada; notas canceladas só quando não há outra. Filial: a do primeiro título.
 */
async function notasDe(codigos) {
	if (!codigos.length) return new Map();
	const linhas = await b.consultar(`SELECT CC.CHEQ_EMIT_RECEB AS cheque, CC.CT_PAGAR_RECEB AS titulo, R.FILIAL AS filial,
			N.CODIGO AS nota, IF(COALESCE(N.CANCELADA, 'N') = 'S', 1, 0) AS cancelada, TRIM(N.NUMERO_NF) AS numero, N.TOTAL_NF AS total, TRIM(N.CHAVE_NFE) AS chave, TRIM(S.SERIE) AS serie
		FROM ${b.FIN()}.contas_cheques CC
		JOIN ${b.FIN()}.ct_receb R ON R.CODIGO = CC.CT_PAGAR_RECEB
		LEFT JOIN ${b.PRI()}.cad_nf N ON N.CODIGO = R.CHAVE_MVTO AND R.CHAVE_MVTO > 0
		LEFT JOIN ${b.PRI()}.series S ON S.CODIGO = N.SERIE AND N.SERIE > 0
		WHERE CC.PAGAR_RECEB = 'R' AND CC.EMIT_RECEB = 'R' AND CC.CHEQ_EMIT_RECEB IN (:codigos)
		ORDER BY CC.CHEQ_EMIT_RECEB, CC.CT_PAGAR_RECEB`, { codigos });
	const mapa = new Map();
	for (const l of linhas) {
		const k = Number(l.cheque);
		if (!mapa.has(k)) mapa.set(k, { filial: Number(l.filial) || 0, notas: [] });
		if (Number(l.nota) > 0) mapa.get(k).notas.push({ cancelada: Number(l.cancelada) === 1, numero: l.numero || '', total: b.r2(l.total), chave: l.chave || '', serie: l.serie || '' });
	}
	const resultado = new Map();
	// Notas não canceladas primeiro (mantendo a ordem do título); entre elas, a primeira com chave
	const escolher = (notas) => notas.find((n) => n.chave) || notas[0] || null;
	for (const [k, { filial, notas }] of mapa) {
		const nota = escolher(notas.filter((n) => !n.cancelada)) || escolher(notas.filter((n) => n.cancelada));
		resultado.set(k, { filial, nota: nota && { numero: nota.numero, total: nota.total, chave: nota.chave, serie: nota.serie } });
	}
	return resultado;
}

/** MSG_EXPORTACAO_DUPLICATAS das empresas pedidas: Map filial → texto (coluna ausente em base antiga: vazio). */
async function mensagens(filiais) {
	if (!filiais.length) return new Map();
	const [coluna] = await parametros.colunasExistentes('empresas', ['MSG_EXPORTACAO_DUPLICATAS']);
	if (!coluna) return new Map();
	const linhas = await b.consultar(`SELECT FILIAL AS filial, MSG_EXPORTACAO_DUPLICATAS AS msg FROM ${b.PRI()}.empresas WHERE FILIAL IN (:filiais)`, { filiais });
	return new Map(linhas.map((l) => [Number(l.filial), String(l.msg ?? '')]));
}

/** Cabeçalho do arquivo: o da empresa do login e, em branco, o primeiro não vazio entre as empresas dos cheques. */
async function cabecalho(filiaisDosCheques) {
	const doLogin = await parametros.empresaDoLogin().catch(() => null);
	const login = doLogin ? String(doLogin.MSG_EXPORTACAO_DUPLICATAS ?? '') : '';
	if (login.trim()) return login;
	const filiais = [...new Set(filiaisDosCheques.filter((f) => f > 0))].sort((x, y) => x - y);
	const msgs = await mensagens(filiais);
	return filiais.map((f) => msgs.get(f) || '').find((m) => m.trim()) || '';
}

/**
 * Exportações anteriores pelo SAX Web (auditoria): Map código → { data_hora, usuario, arquivo } da última. As feitas
 * pelo SAX desktop não ficam registradas.
 */
async function exportadosAntes(codigos) {
	if (!codigos.length) return new Map();
	const linhas = await b.consultar(`SELECT REGISTRO_ID AS registro, DATE_FORMAT(DATA_HORA, '%Y-%m-%d %H:%i:%s') AS data_hora, TRIM(APELIDO) AS usuario, ALTERACOES AS alteracoes
		FROM ${bancoEmpresa.banco('xlog')}.log_alteracao
		WHERE TABELA = 'cheques' AND REGISTRO_ID IN (:registros) AND ACAO = 'A' AND ALTERACOES LIKE :campo
		ORDER BY ID`, { registros: codigos.map(String), campo: `%"campo":"${CAMPO_LOG}"%` });
	const mapa = new Map();
	for (const l of linhas) {
		let arquivoLog = '';
		try { arquivoLog = (JSON.parse(l.alteracoes || '[]').find((a) => a.campo === CAMPO_LOG) || {}).para || ''; } catch (e) { arquivoLog = ''; }
		mapa.set(Number(l.registro), { data_hora: l.data_hora, usuario: l.usuario || '', arquivo: arquivoLog });
	}
	return mapa;
}

/**
 * Prepara a exportação: confere os cheques (limite, empresas, situações) e devolve { cheques, ja_exportados, nome }.
 * Com `gerar`, também { conteudo } (Buffer do arquivo).
 */
async function preparar(pedido, acesso, { gerar = false } = {}) {
	const lista = await cheques(pedido, acesso);
	const codigos = lista.map((c) => c.codigo);
	const [antes, notas] = await Promise.all([exportadosAntes(codigos), gerar ? notasDe(codigos) : new Map()]);
	const nome = nomeArquivo(b.agora().data);
	const jaExportados = lista.filter((c) => antes.has(c.codigo)).map((c) => ({ codigo: c.codigo, numero: c.numero, ...antes.get(c.codigo) }));
	const resultado = { nome, quantidade: lista.length, valor: b.r2(lista.reduce((s, c) => s + c.valor, 0)), cheques: lista, ja_exportados: jaExportados };
	if (!gerar) return resultado;
	const completos = lista.map((c) => {
		const n = notas.get(c.codigo);
		return { ...c, nota: n ? n.nota : null, filial: (n && n.filial) || c.filial_deposito || c.filial_origem };
	});
	resultado.conteudo = arquivo(await cabecalho(completos.map((c) => c.filial)), completos);
	resultado.cheques = completos;
	return resultado;
}

module.exports = {
	LIMITE, TAMANHO_LINHA, CAMPO_LOG, ROTULO_LOG, DATA_ZERO_DELPHI,
	linha, arquivo, nomeArquivo, paraWindows1252, nomeComparavel, padLeft, padRight, cheques, notasDe, cabecalho, exportadosAntes, preparar,
};
