const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/imobiliaria/recibo_proprietario_filtros');
const relatorios = require('./ordem_repasse_relatorios');
const email = require('../../utils/email_financeiro');

/*
 * Imobiliária > Recibos > Consulta recibos do proprietário (SAX desktop: IMOBILIARIA/forms_consulta/
 * u_consultaRecibosProprietario.pas, com o recibo de u_relRepasseAlugueis.pas e o lote de relatorioReciboProprietarioLote.fr3):
 * regras, sem HTTP. Uma linha por título a pagar gerado no faturamento definitivo da ordem de repasse
 * (contrato_adm_ct_pagar com pré-nota e movimento definitivo RA/RE/RF/RR da mesma ordem), com a emissão do recibo e o
 * envio por e-mail. O recibo em si (dados, PDF e e-mail) é o mesmo das ordens de repasse (ordem_repasse_relatorios.js).
 *
 * Correções do desktop que já valem aqui (consulta corrigida no develop em 25/11/2026):
 *   - ligação com o movimento da MESMA ordem e pré-nota > 0 (antes o título aparecia repetido com outro proprietário);
 *   - "Emitidos" = data de emissão > 1900-01-01; "Não emitidos" = nula ou <= 1900-01-01 (a nula ficava fora dos dois);
 *   - lote por pares ordem + proprietário (o .fr3 cruzava a lista de ordens com a de proprietários);
 *   - a emissão do lote grava só os títulos selecionados e só de ordem faturada (o desktop gravava qualquer ordem).
 * Diferenças de propósito: o título aparece uma vez por ordem (o DISTINCT do desktop repetia por competência); a busca
 * não quebra com aspas; a empresa é a do título (P.FILIAL), que é também a das empresas liberadas ao usuário.
 */

class ErroRecibo extends Error {
	/** tipo: 'invalido' | 'nao_encontrado' */
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const consultar = (sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const executar = (sql, replacements = {}) => principal.query(sql, { replacements });
const n = (v) => Number(v) || 0;
const t = (v) => String(v === undefined || v === null ? '' : v).trim();
const centavos = (v) => Math.round((Number(v) || 0) * 100) / 100;
const inteiro = (v) => { const x = parseInt(v, 10); return Number.isFinite(x) && x > 0 ? x : 0; };
const dataIso = (v) => {
	const s = String(v || '').slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || s <= '1900-01-01') return '';
	const [a, m, d] = s.split('-').map(Number);
	const x = new Date(Date.UTC(a, m - 1, d));
	return x.getUTCMonth() === m - 1 && x.getUTCDate() === d ? s : '';
};
const br = (d) => (dataIso(d) ? dataIso(d).split('-').reverse().join('/') : '');
const listaIds = (v) => [...new Set((Array.isArray(v) ? v : String(v ?? '').split(',')).map(inteiro).filter((x) => x > 0))];
const emails = (v) => t(v).split(/[;,]/).map(t).filter(Boolean);
const emailsValidos = (v) => emails(v).length > 0 && emails(v).every((e) => email.EMAIL_VALIDO.test(e));
const dataSql = filtros.dataSql;
const LIMITE_LOTE = 100;

// Situação do recibo na tela (padrão "nao_emitidos", como o desktop abre)
const SITUACOES = {
	emitidos: `${filtros.dataValida('A.DATA_EMISSAO_RECIBO')}`,
	nao_emitidos: `(A.DATA_EMISSAO_RECIBO IS NULL OR A.DATA_EMISSAO_RECIBO <= '1900-01-01')`,
};

const CAMPOS = () => `A.ID_LIGACAO id, A.LIG_ID_ORDEM_ADM ordem, A.LIG_ID_PRENOTA prenota, P.CODIGO titulo, TRIM(P.DOCUMENTO) documento,
	COALESCE(P.VALOR, 0) valor, COALESCE(P.VALOR_PAGO, 0) valor_pago, ${dataSql('P.VENCIMENTO')} vencimento, ${dataSql('P.DATA_PGTO')} data_pagamento,
	P.FILIAL filial, ${filtros.SQL.empresa()} empresa_nome, PN.LIG_ID_PROPRIETARIO proprietario, TRIM(F.RAZAO_SOCIAL) proprietario_razao,
	TRIM(F.NOME_FANTASIA) proprietario_fantasia, TRIM(F.CNPJ) proprietario_documento, F.FIS_JUR fis_jur, TRIM(F.EMAIL) proprietario_email,
	TRIM(O.DESCRICAO) ordem_descricao, COALESCE(O.SITUACAO, 'A') ordem_situacao, ${dataSql('O.DATA_REFER_FATUR')} data_refer_fatur,
	${filtros.SQL.mesReferencia()} mes_referencia, ${dataSql('A.DATA_EMISSAO_RECIBO')} data_emissao_recibo, A.ID_USUARIO_EMISSOR_RECIBO usuario_emissor,
	TRIM(V.NOME) usuario_emissor_nome, ${dataSql('A.DATA_ENVIO_EMAIL')} data_envio_email`;

/** Nome do proprietário para exibir: fantasia ou razão social, ignorando os só com símbolos. */
const nomeValido = (v) => (/[\p{L}\p{N}]/u.test(t(v)) ? t(v) : '');

function normalizar(r) {
	const fantasia = nomeValido(r.proprietario_fantasia);
	const razao = nomeValido(r.proprietario_razao);
	const ordem = n(r.ordem);
	return {
		...r,
		id: n(r.id),
		ordem,
		ordem_codigo: helper.verificarCodificarPk(ordem),
		ordem_descricao: t(r.ordem_descricao),
		ordem_situacao: t(r.ordem_situacao) || 'A',
		ordem_situacao_nome: filtros.SITUACOES_ORDEM[t(r.ordem_situacao) || 'A'] || t(r.ordem_situacao),
		faturada: t(r.ordem_situacao) === 'F' ? 'S' : 'N',
		prenota: n(r.prenota),
		titulo: n(r.titulo),
		documento: t(r.documento),
		valor: centavos(r.valor),
		valor_pago: centavos(r.valor_pago),
		vencimento: r.vencimento || '',
		data_pagamento: r.data_pagamento || '',
		pago: r.data_pagamento ? 'S' : 'N',
		filial: n(r.filial),
		empresa_nome: t(r.empresa_nome),
		proprietario: n(r.proprietario),
		proprietario_nome: razao || fantasia || (n(r.proprietario) ? `Fornecedor ${n(r.proprietario)}` : ''),
		proprietario_razao: razao,
		proprietario_fantasia: fantasia,
		proprietario_documento: t(r.proprietario_documento),
		fis_jur: t(r.fis_jur).toUpperCase(),
		tipo_pessoa_nome: filtros.TIPOS_PESSOA[t(r.fis_jur).toUpperCase()] || '',
		proprietario_email: t(r.proprietario_email),
		email_valido: emailsValidos(r.proprietario_email),
		data_refer_fatur: r.data_refer_fatur || '',
		mes_referencia: t(r.mes_referencia),
		data_emissao_recibo: r.data_emissao_recibo || '',
		emitido: r.data_emissao_recibo ? 'S' : 'N',
		usuario_emissor: n(r.usuario_emissor),
		usuario_emissor_nome: t(r.usuario_emissor_nome),
		data_envio_email: r.data_envio_email || '',
		email_enviado: r.data_envio_email ? 'S' : 'N',
	};
}

const ORDENACOES = {
	proprietario: 'F.RAZAO_SOCIAL',
	ordem: 'A.LIG_ID_ORDEM_ADM',
	ordem_descricao: 'O.DESCRICAO',
	mes_referencia: 'O.DATA_REFER_FATUR',
	filial: 'P.FILIAL',
	documento: 'P.DOCUMENTO',
	titulo: 'P.CODIGO',
	valor: 'P.VALOR',
	vencimento: 'P.VENCIMENTO',
	data_pagamento: 'P.DATA_PGTO',
	data_emissao_recibo: 'A.DATA_EMISSAO_RECIBO',
	usuario_emissor: 'V.NOME',
	data_envio_email: 'A.DATA_ENVIO_EMAIL',
};

/** ORDER BY pedida (JSON [{ campo, ordem }]); sem ordem, a do desktop: proprietário e ordem. */
function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, F.RAZAO_SOCIAL, A.LIG_ID_ORDEM_ADM, A.ID_LIGACAO`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, A.ID_LIGACAO`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return 'F.RAZAO_SOCIAL, A.LIG_ID_ORDEM_ADM, A.ID_LIGACAO';
}

/**
 * Condição da listagem (sem o WHERE). q: { texto, situacao (emitidos|nao_emitidos|''), email (S|N), proprietario,
 * filial, referencia_inicio, referencia_fim, ids, avancado }. `filtroFilial` = filiais.condicao(req, 'P.FILIAL').
 */
function condicao(q = {}, { permitido = () => true, filtroFilial = '' } = {}) {
	const where = [filtros.BASE()];
	const repl = {};
	if (filtroFilial) where.push(filtroFilial.replace(/^\s*AND\s+/i, ''));
	if (SITUACOES[q.situacao]) where.push(SITUACOES[q.situacao]);
	if (q.email === 'S') where.push(filtros.dataValida('A.DATA_ENVIO_EMAIL'));
	if (q.email === 'N') where.push("(A.DATA_ENVIO_EMAIL IS NULL OR A.DATA_ENVIO_EMAIL <= '1900-01-01')");
	if (inteiro(q.proprietario)) { where.push('PN.LIG_ID_PROPRIETARIO = :proprietario'); repl.proprietario = inteiro(q.proprietario); }
	if (inteiro(q.filial)) { where.push('P.FILIAL = :filial'); repl.filial = inteiro(q.filial); }
	if (dataIso(q.referencia_inicio)) { where.push('O.DATA_REFER_FATUR >= :refInicio'); repl.refInicio = dataIso(q.referencia_inicio); }
	if (dataIso(q.referencia_fim)) { where.push('O.DATA_REFER_FATUR <= :refFim'); repl.refFim = dataIso(q.referencia_fim); }
	if (q.ids !== undefined && q.ids !== '') {
		const ids = listaIds(q.ids);
		where.push(ids.length ? `A.ID_LIGACAO IN (${ids.join(',')})` : '1 = 0');
	}

	const texto = t(q.texto).slice(0, 100);
	if (texto) {
		repl.texto = `%${texto}%`;
		const busca = ['F.RAZAO_SOCIAL LIKE :texto', 'F.NOME_FANTASIA LIKE :texto', 'V.NOME LIKE :texto', 'P.DOCUMENTO LIKE :texto', 'F.CNPJ LIKE :texto'];
		const digitos = texto.replace(/\D/g, '');
		if (/^\d+$/.test(texto)) {
			busca.unshift('A.LIG_ID_ORDEM_ADM = :numero', 'P.CODIGO = :numero');
			repl.numero = Number(texto);
		}
		// CPF/CNPJ digitado com ou sem a pontuação
		if (digitos.length >= 5) {
			busca.push(`${filtros.SQL.documentoDigitos()} LIKE :digitos`);
			repl.digitos = `%${digitos}%`;
		}
		where.push(`(${busca.join(' OR ')})`);
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroRecibo('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	return { sql: where.join(' AND '), repl };
}

/** Listagem com contagem, soma do valor dos títulos, colunas escolhidas, ordem e página. */
async function listar(q = {}, { permitido = () => true, filtroFilial = '' } = {}) {
	const c = condicao(q, { permitido, filtroFilial });
	const [tot] = await consultar(`SELECT COUNT(*) total, SUM(P.VALOR) valor FROM ${filtros.FROM()} WHERE ${c.sql}`, c.repl);
	const resposta = { total: n(tot.total), totais: { valor: centavos(tot.valor) } };
	if (q.somente_total === '1' || q.somente_total === 1) return resposta;

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido).filter((k) => catalogo[k].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? `LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${CAMPOS()} ${colunasGrid.selectExtra(catalogo, extras)} FROM ${filtros.FROM()}
		WHERE ${c.sql} ORDER BY ${ordenacao(q.ordem, extras)} ${pagina}`, c.repl);
	return { ...resposta, data: linhas.map(normalizar) };
}

/** Linhas pelos ids (ligações), só as que o usuário vê; na ordem pedida. */
async function lerVarios(ids, filtroFilial = '') {
	const lista = listaIds(ids);
	if (!lista.length) return [];
	const c = condicao({ ids: lista.join(',') }, { filtroFilial });
	const linhas = (await consultar(`SELECT ${CAMPOS()} FROM ${filtros.FROM()} WHERE ${c.sql}`, c.repl)).map(normalizar);
	const porId = new Map(linhas.map((l) => [l.id, l]));
	return lista.map((i) => porId.get(i)).filter(Boolean);
}

async function lerOuFalhar(id, filtroFilial = '') {
	const [r] = await lerVarios([id], filtroFilial);
	if (!r) throw new ErroRecibo('nao_encontrado', 'Recibo não encontrado (o título pode ter sido estornado ou ser de uma empresa não liberada para você).');
	return r;
}

/** GET /recibo_proprietario/:id/resumo — prévia: proprietário com contato, ordem, título e recibo. */
async function resumo(id, filtroFilial = '') {
	const r = await lerOuFalhar(id, filtroFilial);
	const [[f], [o]] = await Promise.all([
		consultar(`SELECT TRIM(TELEFONE) telefone, TRIM(CELULAR) celular, TRIM(ENDERECO) endereco, TRIM(NUMERO) numero, TRIM(BAIRRO) bairro,
			TRIM(CIDADE) cidade, TRIM(ESTADO) estado, TRIM(CEP) cep FROM ${filtros.publico()}.cad_forn WHERE CODIGO = :c`, { c: r.proprietario }),
		consultar(`SELECT ${dataSql('O.DATA_FATURAMENTO')} data_faturamento, COALESCE(O.TOTAL_VALOR, 0) total_valor,
			(SELECT COUNT(*) FROM prenota_servico p WHERE p.LIG_ID_ORDEM_ADM = O.ID_ORDEM) qtd_prenotas,
			(SELECT COALESCE(p.TOTAL_SERVICO, 0) FROM prenota_servico p WHERE p.ID = :prenota) taxa,
			(SELECT p.LIG_CODIGO_NF FROM prenota_servico p WHERE p.ID = :prenota) nota
			FROM ordens_contrato_adm O WHERE O.ID_ORDEM = :ordem`, { ordem: r.ordem, prenota: r.prenota }),
	]);
	const contato = f || {};
	const preenchido = (v) => (/\d{4}/.test(String(v || '').replace(/\D/g, '').replace(/^0+$/, '')) ? t(v) : '');
	return {
		...r,
		contato: {
			telefone: preenchido(contato.telefone), celular: preenchido(contato.celular),
			endereco: [t(contato.endereco), t(contato.numero)].filter(Boolean).join(', '), bairro: t(contato.bairro),
			cidade: t(contato.cidade), estado: t(contato.estado), cep: t(contato.cep),
		},
		ordem_info: o ? { data_faturamento: o.data_faturamento || '', total_valor: centavos(o.total_valor), taxa: centavos(o.taxa), nfse: n(o.nota) > 0 } : null,
		referencia_padrao: relatorios.referenciaPadrao({ descricao: r.ordem_descricao }),
	};
}

/**
 * Dados dos recibos dos registros escolhidos (pares ordem + proprietário), um documento por ordem como o recibo das
 * ordens de repasse (ordem_repasse_relatorios.recibo). q: { data_pagamento (obrigatória), data_faturamento, referencia }:
 * sem data de faturamento e referência, cada ordem usa as dela. Não grava nada.
 */
async function recibos(ids, filtroFilial = '', q = {}) {
	const lista = listaIds(ids);
	if (!lista.length) throw new ErroRecibo('invalido', 'Selecione ao menos um recibo.');
	if (lista.length > LIMITE_LOTE) throw new ErroRecibo('invalido', `Selecione até ${LIMITE_LOTE} recibos por vez.`);
	if (!dataIso(q.data_pagamento)) throw new ErroRecibo('invalido', 'Você deve digitar uma data para pagamento.');
	const linhas = await lerVarios(lista, filtroFilial);
	if (!linhas.length) throw new ErroRecibo('nao_encontrado', 'Nenhum dos recibos escolhidos foi encontrado.');

	// Pares ordem + proprietário (o mesmo proprietário em duas ordens gera dois recibos; dois títulos do mesmo par, um só)
	const pares = [];
	for (const l of linhas) {
		if (!pares.some((p) => p.ordem === l.ordem && p.proprietario === l.proprietario)) pares.push({ ordem: l.ordem, proprietario: l.proprietario, ids: [] });
		pares.find((p) => p.ordem === l.ordem && p.proprietario === l.proprietario).ids.push(l.id);
	}
	const documentos = [];
	const semRecibo = [];
	for (const par of pares) {
		const parametros = { data_pagamento: q.data_pagamento, proprietario: par.proprietario };
		if (dataIso(q.data_faturamento)) parametros.data_faturamento = q.data_faturamento;
		if (t(q.referencia)) parametros.referencia = t(q.referencia);
		// A empresa liberada já foi conferida pelo título (lerVarios)
		const d = await relatorios.recibo(helper.verificarCodificarPk(par.ordem), '', parametros);
		if (!d.recibos.length) {
			semRecibo.push({ ordem: par.ordem, proprietario: par.proprietario, ids: par.ids });
			continue;
		}
		let doc = documentos.find((x) => x.ordem.numero === par.ordem);
		if (!doc) {
			doc = { ...d, recibos: [] };
			documentos.push(doc);
		}
		doc.recibos.push(...d.recibos.map((r) => ({ ...r, ids: par.ids })));
	}
	return { documentos, qtd_recibos: documentos.reduce((s, d) => s + d.recibos.length, 0), sem_recibo: semRecibo, linhas };
}

/** Situação de emissão/envio das ligações do título na ordem (o "antes" da auditoria). */
async function situacaoTitulo(titulo, ordem) {
	const [s] = await consultar(`SELECT ${dataSql('MAX(A.DATA_EMISSAO_RECIBO)')} data_emissao_recibo, MAX(A.ID_USUARIO_EMISSOR_RECIBO) usuario,
		(SELECT TRIM(v.NOME) FROM ${filtros.publico()}.cad_vend v WHERE v.CODIGO = MAX(A.ID_USUARIO_EMISSOR_RECIBO)) usuario_nome,
		${dataSql('MAX(A.DATA_ENVIO_EMAIL)')} data_envio_email
		FROM contrato_adm_ct_pagar A WHERE A.LIG_CODIGO_CT_PAGAR = :titulo AND A.LIG_ID_ORDEM_ADM = :ordem`, { titulo, ordem });
	return s || {};
}

/**
 * Grava a emissão do recibo (data de hoje e usuário) nos títulos escolhidos, só os de ordem faturada (AtualizarStatusRecibo
 * do desktop corrigido). Devolve { gravados: [{ linha, antes, depois }], ignorados: [{ id, motivo }] }.
 */
async function registrarEmissao(ids, filtroFilial = '', usuario = 0) {
	const lista = listaIds(ids);
	if (!lista.length) throw new ErroRecibo('invalido', 'Selecione ao menos um recibo.');
	if (lista.length > LIMITE_LOTE) throw new ErroRecibo('invalido', `Selecione até ${LIMITE_LOTE} recibos por vez.`);
	const linhas = await lerVarios(lista, filtroFilial);
	const gravados = [];
	const ignorados = lista.filter((i) => !linhas.some((l) => l.id === i)).map((i) => ({ id: i, motivo: 'Recibo não encontrado.' }));
	const feitos = new Set();
	for (const l of linhas) {
		if (l.ordem_situacao !== 'F') {
			ignorados.push({ id: l.id, motivo: `Ordem ${l.ordem} não faturada: a emissão não é gravada.` });
			continue;
		}
		const chave = `${l.titulo}|${l.ordem}`;
		if (feitos.has(chave)) continue;
		feitos.add(chave);
		const antes = await situacaoTitulo(l.titulo, l.ordem);
		await executar(`UPDATE contrato_adm_ct_pagar SET DATA_EMISSAO_RECIBO = CURRENT_DATE, ID_USUARIO_EMISSOR_RECIBO = :usuario
			WHERE LIG_CODIGO_CT_PAGAR = :titulo AND LIG_ID_ORDEM_ADM = :ordem`, { usuario: n(usuario), titulo: l.titulo, ordem: l.ordem });
		const depois = await situacaoTitulo(l.titulo, l.ordem);
		gravados.push({ linha: l, antes, depois });
	}
	return { gravados, ignorados };
}

/**
 * Monta (e envia, se `enviar`) o e-mail do recibo de um registro, com o PDF (base64) gerado pelo front: o mesmo e-mail
 * das ordens de repasse (ordem_repasse_relatorios.emailRecibo), para o título do registro. corpo: { pdf, modelo, mensagem }.
 */
async function enviarEmail(id, filtroFilial = '', corpo = {}, { usuario = 0, enviar = false } = {}) {
	const l = await lerOuFalhar(id, filtroFilial);
	const antes = await situacaoTitulo(l.titulo, l.ordem);
	const r = await relatorios.emailRecibo(helper.verificarCodificarPk(l.ordem), '', {
		proprietario: l.proprietario, ct_pagar: l.titulo, modelo: corpo.modelo, mensagem: corpo.mensagem, pdf: corpo.pdf,
	}, { usuario, enviar });
	const depois = r.enviado ? await situacaoTitulo(l.titulo, l.ordem) : antes;
	return { ...r, linha: l, antes, depois };
}

/**
 * GET /recibo_proprietario/opcoes — empresas liberadas, modelos de e-mail (tipo C) e a empresa inicial do filtro: com o
 * parâmetro "Exigir empresa" (principal.parametros.EXIGIR_EMPRESA = S) a tela abre na empresa do login, como o recibo do
 * desktop (u_relRepasseAlugueis.FormShow); sem ele, em todas.
 */
async function opcoes(empresas, filialDoLogin = 0) {
	const [modelos, [p]] = await Promise.all([
		consultar("SELECT ID id, TRIM(DESCRICAO) descricao, LIG_ID_FILIAL filial FROM configuracao_modelo_email WHERE TIPO_DESTINATARIO = 'C' ORDER BY DESCRICAO").catch(() => []),
		consultar('SELECT EXIGIR_EMPRESA e FROM parametros LIMIT 1').catch(() => []),
	]);
	const exigir = p && t(p.e).toUpperCase() === 'S' ? 'S' : 'N';
	const doLogin = empresas.some((e) => e.filial === n(filialDoLogin)) ? n(filialDoLogin) : 0;
	return {
		empresas, modelos_email: modelos.map((m) => ({ id: n(m.id), descricao: t(m.descricao), filial: n(m.filial) })), limite_lote: LIMITE_LOTE,
		exigir_empresa: exigir, filial_inicial: exigir === 'S' ? doLogin : 0,
	};
}

/** Texto do registro para a auditoria e as mensagens. */
const descrever = (l) => `Título ${l.titulo}${l.documento ? ` (${l.documento})` : ''} - ordem ${l.ordem} - ${l.proprietario} ${l.proprietario_nome}`;

module.exports = {
	ErroRecibo, listar, lerVarios, lerOuFalhar, resumo, recibos, registrarEmissao, enviarEmail, opcoes, descrever, br, LIMITE_LOTE,
	_interno: { condicao, ordenacao, normalizar, SITUACOES },
};
