const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/contabil/sped_creditos_filtros');

/*
 * Contábil e Escrita > SPED > Créditos de ICMS, ICMS ST e IPI (SAX desktop: Empresas > menu "Sped Fiscal - Créditos",
 * _Shared/forms_cadastro/u_cadastroParamCreditosSped.pas, permissão 692): regras do cadastro, sem HTTP.
 * Tabela principal.sped_fiscal_creditos (latin1, chave única FILIAL + ID_TRANSACAO + ID_SERIE + CFOP). O motor do SPED
 * (services/sped_fiscal/blocoC.js e blocoD.js) aplica a regra nas entradas pela transação, série e CFOP do item; sem
 * regra, credita ICMS, ICMS ST e IPI. Regras do desktop mantidas:
 *   - transação de entrada (ENT_SAI = 'E') da própria empresa; série da empresa; CFOP de entrada (1, 2 ou 3 + três
 *     algarismos), gravado como "1.102";
 *   - pelo menos um dos três créditos desmarcado (uma regra que credita tudo é igual a não ter regra);
 *   - uma regra por empresa, transação, série e CFOP (409 com a regra que já existe).
 * Diferenças: série e CFOP fora da lista da transação (o desktop só oferecia os da transação) são aceitos com aviso,
 * porque a transação pode mudar depois; empresa não liberada ao usuário (Liberação de filial) responde 404.
 */

const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const { SQL, PUB } = filtros;
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você.';

/** Regra não atendida. tipo: 'invalido' (422) | 'nao_encontrado' (404) | 'repetido' (409). */
class ErroCredito extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const FROM = `sped_fiscal_creditos c
	LEFT JOIN empresas e ON e.FILIAL = c.FILIAL
	LEFT JOIN transacoes t ON t.FILIAL = c.FILIAL AND t.CODIGO = c.ID_TRANSACAO
	LEFT JOIN series s ON s.CODIGO = c.ID_SERIE`;

const SELECT_BASE = () => `c.ID id, c.FILIAL filial, ${SQL.EMPRESA} empresa, c.ID_TRANSACAO transacao, ${SQL.TRANSACAO} transacao_nome,
	c.ID_SERIE serie, ${SQL.SERIE} serie_nome, ${SQL.MODELO} modelo, TRIM(c.CFOP) cfop, ${SQL.CFOP_DESCRICAO()} cfop_descricao,
	c.CREDITAR_ICMS creditar_icms, c.CREDITAR_ICMSST creditar_icmsst, c.CREDITAR_IPI creditar_ipi,
	IFNULL(c.CREDITAR_ICMSST_OUTRAS_DESPESAS, 'N') icmsst_outras_despesas, IFNULL(c.CREDITAR_IPI_OUTRAS_DESPESAS, 'N') ipi_outras_despesas,
	${SQL.SERIE_NA_TRANSACAO} serie_na_transacao, ${SQL.CFOP_NA_TRANSACAO()} cfop_na_transacao, t.CODIGO transacao_existe, s.CODIGO serie_existe`;

const ORDENACOES = {
	transacao: ['c.ID_TRANSACAO'],
	empresa: ['c.FILIAL'],
	serie: [SQL.SERIE],
	cfop: ['c.CFOP'],
	creditar_icms: ['c.CREDITAR_ICMS'],
	creditar_icmsst: ['c.CREDITAR_ICMSST'],
	creditar_ipi: ['c.CREDITAR_IPI'],
	icmsst_outras_despesas: ['c.CREDITAR_ICMSST_OUTRAS_DESPESAS'],
	ipi_outras_despesas: ['c.CREDITAR_IPI_OUTRAS_DESPESAS'],
	conferencia: [`${SQL.SERIE_NA_TRANSACAO}`],
	codigo: ['c.ID'],
};

const sn = (v) => (String(v).toUpperCase() === 'S' ? 'S' : 'N');

function formatar(l) {
	const id = Number(l.id) || 0;
	const foraDaTransacao = l.serie_na_transacao === 'N' || l.cfop_na_transacao === 'N';
	return {
		codigo: helper.verificarCodificarPk(id),
		numero: id,
		filial: Number(l.filial) || 0,
		empresa: l.empresa ? `${l.filial} - ${l.empresa}` : String(l.filial || ''),
		transacao: Number(l.transacao) || 0,
		transacao_nome: l.transacao_existe ? `${l.transacao} - ${l.transacao_nome || ''}`.replace(/ - $/, '') : `${l.transacao} - (transação não encontrada)`,
		serie: Number(l.serie) || 0,
		serie_nome: l.serie_existe ? (l.serie_nome || String(l.serie)) : `${l.serie} (série não encontrada)`,
		modelo: l.modelo ? String(l.modelo).trim() : '',
		cfop: l.cfop || '',
		cfop_descricao: l.cfop_descricao || '',
		creditar_icms: sn(l.creditar_icms),
		creditar_icmsst: sn(l.creditar_icmsst),
		creditar_ipi: sn(l.creditar_ipi),
		icmsst_outras_despesas: sn(l.icmsst_outras_despesas),
		ipi_outras_despesas: sn(l.ipi_outras_despesas),
		serie_na_transacao: l.serie_na_transacao === 'S',
		cfop_na_transacao: l.cfop_na_transacao === 'S',
		fora_da_transacao: foraDaTransacao ? 'S' : 'N',
		...Object.fromEntries(Object.entries(l).filter(([k]) => k.startsWith('col_'))),
	};
}

/** Avisos (não impedem gravar) de uma regra lida. */
function avisosDa(r) {
	const avisos = [];
	if (!r.serie_na_transacao) avisos.push(`A série ${r.serie_nome} não está mais entre as séries da transação ${r.transacao_nome}.`);
	if (!r.cfop_na_transacao) avisos.push(`O CFOP ${r.cfop} não está mais entre os CFOPs da transação ${r.transacao_nome}.`);
	return avisos;
}

/** CFOP de entrada normalizado ("1102", "1.102" → "1.102"); null se não for 1, 2 ou 3 + três algarismos. */
function normalizarCfop(valor) {
	const d = String(valor ?? '').replace(/\D/g, '');
	if (!/^[123]\d{3}$/.test(d)) return null;
	return `${d[0]}.${d.slice(1)}`;
}

/** Lê e limpa o que veio da tela; devolve os dados e os problemas que não dependem do banco. */
function lerDados(corpo) {
	const c = corpo || {};
	const problemas = [];
	const filial = Number(c.filial ?? c.empresa);
	const transacao = Number(c.transacao);
	const serie = Number(c.serie);
	const cfopBruto = String(c.cfop ?? '').trim();
	const cfop = normalizarCfop(cfopBruto);
	if (!Number.isInteger(filial) || filial <= 0) problemas.push('Informe a empresa.');
	if (!Number.isInteger(transacao) || transacao <= 0) problemas.push('Informe a transação de entrada.');
	if (!Number.isInteger(serie) || serie <= 0) problemas.push('Informe a série.');
	if (!cfopBruto) problemas.push('Informe o CFOP.');
	else if (!cfop) problemas.push(`CFOP ${cfopBruto} inválido: informe um CFOP de entrada (começando por 1, 2 ou 3), como 1.102.`);
	const flag = (nome, padrao) => {
		const v = c[nome] === undefined || c[nome] === null || c[nome] === '' ? padrao : c[nome];
		if (v === true || v === 'S' || v === 's' || v === 1 || v === '1') return 'S';
		if (v === false || v === 'N' || v === 'n' || v === 0 || v === '0') return 'N';
		problemas.push(`Valor inválido em "${nome}" (use S ou N).`);
		return padrao;
	};
	const dados = {
		filial, transacao, serie, cfop,
		creditar_icms: flag('creditar_icms', 'S'),
		creditar_icmsst: flag('creditar_icmsst', 'S'),
		creditar_ipi: flag('creditar_ipi', 'S'),
		icmsst_outras_despesas: flag('icmsst_outras_despesas', 'N'),
		ipi_outras_despesas: flag('ipi_outras_despesas', 'N'),
	};
	if (dados.creditar_icms === 'S' && dados.creditar_icmsst === 'S' && dados.creditar_ipi === 'S') {
		problemas.push('Desmarque pelo menos um dos créditos (ICMS, ICMS ST ou IPI): sem regra, o SPED já credita os três.');
	}
	return { dados, problemas };
}

/**
 * Valida tudo e devolve os dados e os avisos, ou lança ErroCredito: 404 com empresa não liberada, 422 com a lista
 * completa dos problemas, 409 com a regra repetida.
 */
async function validar(req, corpo, { codigoAtual = 0 } = {}) {
	const { dados, problemas } = lerDados(corpo);
	const avisos = [];
	if (dados.filial > 0) {
		const [empresa] = await consultar('SELECT FILIAL FROM empresas WHERE FILIAL = :filial', { filial: dados.filial });
		if (!empresa || !await filiais.liberada(req, dados.filial)) throw new ErroCredito('nao_encontrado', NAO_LIBERADA);
		if (dados.transacao > 0) {
			const [t] = await consultar(`SELECT CODIGO, TRIM(NOME) NOME, ENT_SAI, SERIE1, SERIE2, SERIE3, SERIE4, SERIE5,
				CFOP01, CFOP02, CFOP03, CFOP04, CFOP05, CFOP06, CFOP07, CFOP08 FROM transacoes WHERE FILIAL = :filial AND CODIGO = :codigo`,
			{ filial: dados.filial, codigo: dados.transacao });
			if (!t) problemas.push(`A transação ${dados.transacao} não existe na empresa ${dados.filial}.`);
			else if (t.ENT_SAI !== 'E') problemas.push(`A transação ${t.CODIGO} - ${t.NOME} não é de entrada: as regras de crédito valem só para as entradas.`);
			else {
				if (dados.serie > 0 && ![t.SERIE1, t.SERIE2, t.SERIE3, t.SERIE4, t.SERIE5].map(Number).includes(dados.serie)) {
					avisos.push(`A série ${dados.serie} não está entre as séries da transação ${t.CODIGO} - ${t.NOME}.`);
				}
				if (dados.cfop) {
					const codigos = [t.CFOP01, t.CFOP02, t.CFOP03, t.CFOP04, t.CFOP05, t.CFOP06, t.CFOP07, t.CFOP08].map(Number).filter((n) => n > 0);
					const [na] = codigos.length ? await consultar(`SELECT 1 ok FROM ${PUB()}.regras_cfop WHERE CODIGO IN (:codigos) AND CFOP = :sufixo LIMIT 1`,
						{ codigos, sufixo: dados.cfop.slice(2) }) : [];
					if (!na) avisos.push(`O CFOP ${dados.cfop} não está entre os CFOPs da transação ${t.CODIGO} - ${t.NOME}.`);
				}
			}
		}
		if (dados.serie > 0) {
			const [s] = await consultar('SELECT CODIGO FROM series WHERE CODIGO = :codigo AND FILIAL = :filial', { codigo: dados.serie, filial: dados.filial });
			if (!s) problemas.push(`A série ${dados.serie} não existe na empresa ${dados.filial}.`);
		}
	}
	if (dados.cfop) {
		const [r] = await consultar(`SELECT CODIGO FROM ${PUB()}.regras_cfop WHERE CFOP = :sufixo LIMIT 1`, { sufixo: dados.cfop.slice(2) });
		if (!r) problemas.push(`O CFOP ${dados.cfop} não está no cadastro de CFOPs.`);
	}
	if (problemas.length) throw new ErroCredito('invalido', problemas.join(' '), { erros: problemas });
	const [outra] = await consultar(`SELECT ID FROM sped_fiscal_creditos WHERE FILIAL = :filial AND ID_TRANSACAO = :transacao AND ID_SERIE = :serie
		AND REPLACE(CFOP, '.', '') = :cfop AND ID <> :codigo LIMIT 1`,
	{ filial: dados.filial, transacao: dados.transacao, serie: dados.serie, cfop: dados.cfop.replace('.', ''), codigo: codigoAtual || 0 });
	if (outra) {
		throw new ErroCredito('repetido', `Já existe uma regra para a empresa ${dados.filial}, a transação ${dados.transacao}, a série ${dados.serie} e o CFOP ${dados.cfop} (regra ${outra.ID}). Altere a regra que já existe.`,
			{ existente: helper.verificarCodificarPk(Number(outra.ID)) });
	}
	return { dados, avisos };
}

/** Regra (sem conferir a empresa liberada); null se não existir. */
async function lerSimples(codigo, transaction) {
	const [linha] = await consultar(`SELECT ${SELECT_BASE()} FROM ${FROM} WHERE c.ID = :codigo`, { codigo }, transaction);
	return linha ? formatar(linha) : null;
}

/** Regra de uma empresa liberada ao usuário; 404 (ErroCredito) se não existir ou a empresa não for liberada. */
async function lerOuFalhar(req, codigo) {
	const registro = await lerSimples(codigo);
	if (!registro || !await filiais.liberada(req, registro.filial)) throw new ErroCredito('nao_encontrado', `Regra de crédito ${codigo} não encontrada.`);
	return registro;
}

/** GET /contabil_sped_creditos/:id — a regra com os avisos de conferência com a transação. */
async function ler(req, id) {
	const registro = await lerOuFalhar(req, codigoReal(id));
	return { ...registro, avisos: avisosDa(registro) };
}

function ordenacao(ordemPedida, extras) {
	const desempate = 'c.FILIAL ASC, c.ID_TRANSACAO ASC, c.ID_SERIE ASC, c.CFOP ASC, c.ID ASC';
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo].map((c) => `${c} ${direcao}`).join(', ')}, ${desempate}`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, ${desempate}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return desempate;
}

/** Busca rápida: código da transação (só números), nome da transação, CFOP (com ou sem ponto) ou série. */
function condicaoTexto(valor) {
	const t = String(valor ?? '').replace(/\s+/g, ' ').trim();
	if (!t) return null;
	const repl = { busca_texto: `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%` };
	const partes = [`${SQL.TRANSACAO} LIKE :busca_texto`, `${SQL.SERIE} LIKE :busca_texto`, `${SQL.CFOP_DESCRICAO()} LIKE :busca_texto`];
	const digitos = t.replace(/\D/g, '');
	if (/^[\d.]+$/.test(t) && digitos) {
		partes.push("REPLACE(c.CFOP, '.', '') LIKE :busca_cfop");
		repl.busca_cfop = `%${digitos}%`;
		if (digitos.length <= 9) {
			partes.unshift('c.ID_TRANSACAO = :busca_codigo');
			repl.busca_codigo = Number(digitos);
		}
	}
	return { sql: partes.join(' OR '), repl };
}

/** Listagem: busca, empresa, créditos (S/N), filtro avançado, colunas escolhidas, ordem e página. Só empresas liberadas. */
async function listar(req, q, { permitido }) {
	const where = ['c.ID > 0'];
	let repl = {};
	where.push(`1 = 1${await filiais.condicao(req, 'c.FILIAL')}`);
	if (Number(q.filial || q.empresa) > 0) {
		where.push('c.FILIAL = :filial');
		repl.filial = Number(q.filial || q.empresa);
	}
	for (const [param, coluna] of [['creditar_icms', 'CREDITAR_ICMS'], ['creditar_icmsst', 'CREDITAR_ICMSST'], ['creditar_ipi', 'CREDITAR_IPI']]) {
		if (['S', 'N'].includes(String(q[param] || '').toUpperCase())) where.push(`c.${coluna} = ${principal.escape(String(q[param]).toUpperCase())}`);
	}
	if (['S', 'N'].includes(String(q.fora_da_transacao || '').toUpperCase())) where.push(`${SQL.FORA_DA_TRANSACAO()} = ${principal.escape(String(q.fora_da_transacao).toUpperCase())}`);
	const busca = condicaoTexto(q.texto);
	if (busca) {
		where.push(`(${busca.sql})`);
		repl = { ...repl, ...busca.repl };
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroCredito('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = where.join(' AND ');
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${FROM} WHERE ${condicao}`, repl);
	if (String(q.somente_total) === '1') return { total: Number(total) || 0 };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? ` LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${SELECT_BASE()}${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')}
		FROM ${FROM} WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)}${pagina}`, repl);
	return { total: Number(total) || 0, data: linhas.map(formatar) };
}

const valoresGravar = (d) => ({
	filial: d.filial, transacao: d.transacao, serie: d.serie, cfop: d.cfop,
	icms: d.creditar_icms, st: d.creditar_icmsst, ipi: d.creditar_ipi, stOutras: d.icmsst_outras_despesas, ipiOutras: d.ipi_outras_despesas,
});

/** Inclui a regra; devolve { registro, avisos }. */
async function incluir(req, corpo) {
	const { dados, avisos } = await validar(req, corpo);
	const [id] = await principal.query(`INSERT INTO sped_fiscal_creditos (FILIAL, ID_TRANSACAO, ID_SERIE, CFOP, CREDITAR_ICMS, CREDITAR_ICMSST,
		CREDITAR_IPI, CREDITAR_ICMSST_OUTRAS_DESPESAS, CREDITAR_IPI_OUTRAS_DESPESAS)
		VALUES (:filial, :transacao, :serie, :cfop, :icms, :st, :ipi, :stOutras, :ipiOutras)`, { replacements: valoresGravar(dados), type: QueryTypes.INSERT });
	return { registro: await lerSimples(Number(id) || 0), avisos };
}

/** Altera a regra (inclusive a empresa, se as duas forem liberadas); devolve { antes, depois, avisos }. */
async function alterar(req, id, corpo) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(req, codigo);
	const filialPedida = corpo ? (corpo.filial ?? corpo.empresa) : undefined;
	const { dados, avisos } = await validar(req, { ...corpo, filial: filialPedida ?? antes.filial }, { codigoAtual: codigo });
	await principal.query(`UPDATE sped_fiscal_creditos SET FILIAL = :filial, ID_TRANSACAO = :transacao, ID_SERIE = :serie, CFOP = :cfop,
		CREDITAR_ICMS = :icms, CREDITAR_ICMSST = :st, CREDITAR_IPI = :ipi, CREDITAR_ICMSST_OUTRAS_DESPESAS = :stOutras,
		CREDITAR_IPI_OUTRAS_DESPESAS = :ipiOutras WHERE ID = :codigo`, { replacements: { ...valoresGravar(dados), codigo }, type: QueryTypes.UPDATE });
	return { antes, depois: await lerSimples(codigo), avisos };
}

/**
 * Exclui as regras informadas (códigos separados por vírgula), tudo ou nada: se alguma não existir ou for de empresa
 * não liberada, nenhuma é excluída (404). As regras não são usadas por outros cadastros (o motor só as lê ao gerar).
 * Devolve as regras excluídas (para o log).
 */
async function excluir(req, ids) {
	const codigos = [...new Set(String(ids ?? '').split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroCredito('invalido', 'Informe as regras a excluir.', { erros: ['Informe as regras a excluir.'] });
	const registros = [];
	const faltando = [];
	for (const c of codigos) {
		const r = await lerSimples(c);
		if (r && await filiais.liberada(req, r.filial)) registros.push(r); else faltando.push(c);
	}
	if (faltando.length) throw new ErroCredito('nao_encontrado', `Regra(s) de crédito não encontrada(s): ${faltando.join(', ')}. Nada foi excluído.`);
	await principal.query('DELETE FROM sped_fiscal_creditos WHERE ID IN (:codigos)', { replacements: { codigos }, type: QueryTypes.DELETE });
	return registros;
}

/**
 * Opções do formulário de uma empresa liberada: transações de entrada com as séries e os CFOPs de cada uma (como o
 * desktop: cada CFOP da transação vira 1.xxx, 2.xxx e 3.xxx) e todas as séries da empresa.
 */
async function opcoes(req, filial) {
	const empresas = await filtros.empresasLiberadas(req);
	const f = Number(filial) || (empresas[0] && empresas[0].valor) || 0;
	if (!f) return { empresas, filial: null, transacoes: [], series: [] };
	if (!empresas.some((e) => e.valor === f)) throw new ErroCredito('nao_encontrado', NAO_LIBERADA);
	const series = await consultar(`SELECT s.CODIGO codigo, ${SQL.SERIE} nome, ${SQL.MODELO} modelo FROM series s WHERE s.FILIAL = :filial ORDER BY s.CODIGO`, { filial: f });
	const transacoes = await consultar(`SELECT CODIGO, TRIM(NOME) NOME, SERIE1, SERIE2, SERIE3, SERIE4, SERIE5,
		CFOP01, CFOP02, CFOP03, CFOP04, CFOP05, CFOP06, CFOP07, CFOP08 FROM transacoes WHERE FILIAL = :filial AND ENT_SAI = 'E' ORDER BY CODIGO`, { filial: f });
	const codigosCfop = [...new Set(transacoes.flatMap((t) => [t.CFOP01, t.CFOP02, t.CFOP03, t.CFOP04, t.CFOP05, t.CFOP06, t.CFOP07, t.CFOP08].map(Number)).filter((n) => n > 0))];
	const regras = codigosCfop.length ? await consultar(`SELECT CODIGO, CFOP, TRIM(DESCRICAO) DESCRICAO FROM ${PUB()}.regras_cfop WHERE CODIGO IN (:codigosCfop)`, { codigosCfop }) : [];
	const porCodigo = new Map(regras.map((r) => [Number(r.CODIGO), r]));
	const seriePorCodigo = new Map(series.map((s) => [Number(s.codigo), s]));
	return {
		empresas,
		filial: f,
		series: series.map((s) => ({ codigo: Number(s.codigo), nome: s.nome, modelo: s.modelo ? String(s.modelo).trim() : '' })),
		transacoes: transacoes.map((t) => {
			const sufixos = [t.CFOP01, t.CFOP02, t.CFOP03, t.CFOP04, t.CFOP05, t.CFOP06, t.CFOP07, t.CFOP08].map(Number).filter((n) => porCodigo.has(n)).map((n) => porCodigo.get(n));
			const cfops = [];
			for (const r of sufixos) {
				for (const p of ['1', '2', '3']) {
					const cfop = `${p}.${String(r.CFOP).trim()}`;
					if (!cfops.some((c) => c.cfop === cfop)) cfops.push({ cfop, descricao: r.DESCRICAO || '' });
				}
			}
			return {
				codigo: Number(t.CODIGO),
				nome: `${t.CODIGO} - ${t.NOME || ''}`.replace(/ - $/, ''),
				series: [t.SERIE1, t.SERIE2, t.SERIE3, t.SERIE4, t.SERIE5].map(Number).filter((n) => seriePorCodigo.has(n))
					.map((n) => ({ codigo: n, nome: seriePorCodigo.get(n).nome })),
				cfops,
			};
		}),
	};
}

/** Texto curto da regra para o log e as mensagens. */
const descrever = (r) => `Empresa ${r.filial}, transação ${r.transacao}, série ${r.serie_nome}, CFOP ${r.cfop}`;

module.exports = {
	ErroCredito, NAO_LIBERADA, normalizarCfop, lerDados, validar, lerSimples, lerOuFalhar, ler, listar, incluir, alterar, excluir,
	descrever, condicaoTexto, ordenacao, avisosDa, opcoes,
};
