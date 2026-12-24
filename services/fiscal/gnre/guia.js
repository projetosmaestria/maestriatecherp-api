const b = require('../dfe/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const r = require('./regras');
const { pagamento } = require('./mensagens');

/*
 * Guia GNRE do faturamento: proposta, geração (conta a pagar e guia na mesma transação) e alteração dos dados.
 * Como o desktop (VENDAS/PgtoSubstTribut.pas e uGNRe.pas), com as correções aprovadas em 24/12/2026
 * (docs/gnre/01_levantamento.md): grava as duas ou nenhuma; barra só a guia repetida do mesmo imposto; a referência é
 * sugerida pela emissão; e nota sem valor responde o motivo.
 * O desktop grava 0 em receita, documento, produto e detalhamento sem escolha; aqui vai NULL (0 e NULL valem o mesmo).
 */

const PRI = () => bancoEmpresa.banco('principal');
const FIN = () => bancoEmpresa.banco('financeiro');
const { num, texto } = r;

class ErroGnre extends Error {
	constructor(status, mensagem, erros = [], extra = {}) {
		super(mensagem);
		this.status = status;
		this.erros = erros;
		this.extra = extra;
	}
}

/** Colunas que o script_gnre.sql acrescenta (base sem ele: lê sem elas e não grava). */
const cacheColunas = bancoEmpresa.porEmpresa(() => ({ completo: false, tabela: false }));
async function estrutura() {
	const c = cacheColunas();
	if (c.completo) return c;
	const l = await b.consultar(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'gnre'`, { banco: `${bancoEmpresa.prefixo()}_principal` });
	const nomes = new Set(l.map((x) => String(x.c).toUpperCase()));
	c.tabela = nomes.size > 0;
	c.completo = ['MES_REFERENCIA', 'ANO_REFERENCIA', 'DATA_DESPACHO_ADUANEIRO'].every((x) => nomes.has(x));
	return c;
}
async function exigirEstrutura() {
	if (!(await estrutura()).completo) {
		throw new ErroGnre(422, 'O banco desta empresa ainda não tem os campos da guia GNRE do MaestriaTech. Peça ao suporte para aplicar o script do banco (script_gnre.sql).');
	}
}

async function nota(codigo, t = null, travar = false) {
	const [n] = await b.consultar(`SELECT nf.CODIGO codigo, nf.FILIAL filial, nf.NUMERO_NF numero, nf.SERIE serie, TRIM(s.NOME) serie_nome, nf.CLI_FOR cli_for,
			nf.CODIGO_CLI_FOR cliente, TRIM(c.NOME) cliente_nome, UPPER(TRIM(nf.ESTADO_CLI_FOR)) uf, DATE_FORMAT(nf.DATA_EMISSAO, '%Y-%m-%d') emissao, nf.DEPART centro_custo,
			nf.VALOR_ICMS_SUB valor_icms_st, nf.VALOR_DIFAL valor_difal, nf.VALOR_FCP valor_fcp, IFNULL(nf.CANCELADA, 'N') cancelada,
			TRIM(IFNULL(nf.SITUACAO_NFE, 'N')) situacao_nfe,
			(SELECT t.CALCULO_GUIA_GNRE FROM ${PRI()}.transacoes t WHERE t.CODIGO = nf.TRANSACAO ORDER BY (t.FILIAL = nf.FILIAL) DESC LIMIT 1) calculo
		FROM ${PRI()}.cad_nf nf
		LEFT JOIN ${PRI()}.series s ON s.CODIGO = nf.SERIE
		LEFT JOIN ${bancoEmpresa.banco('publico')}.cad_clie c ON c.CODIGO = nf.CODIGO_CLI_FOR AND nf.CLI_FOR = 'C'
		WHERE nf.CODIGO = :codigo${travar ? ' FOR UPDATE' : ''}`, { codigo: num(codigo) }, t);
	return n || null;
}

const descricaoNota = (n) => `${texto(n.serie_nome)}-${texto(n.numero)}`.replace(/^-/, '');

/** Guias da nota (ou só uma), com a conta a pagar e a situação. */
async function guias(codigoNota, { guia = 0, t = null } = {}) {
	const e = await estrutura();
	if (!e.tabela) return [];
	const novas = e.completo ? `g.MES_REFERENCIA mes_referencia, g.ANO_REFERENCIA ano_referencia, DATE_FORMAT(g.DATA_DESPACHO_ADUANEIRO, '%Y-%m-%d') data_despacho,`
		: 'NULL mes_referencia, NULL ano_referencia, NULL data_despacho,';
	const lista = await b.consultar(`SELECT g.ID id, g.TIPO_IMPOSTO tipo_imposto, NULLIF(g.RECEITA_GNRE_ID, 0) receita, NULLIF(g.DOCUMENTO_GNRE_ID, 0) documento,
			NULLIF(g.PRODUTO_GNRE_ID, 0) produto, NULLIF(g.DETALHAMENTO_GNRE_ID, 0) detalhamento, IFNULL(g.TRANSMITIR_INSCRICAO_ESTADUAL, 'N') transmitir_ie,
			CAST(g.PERIODO_REFERENCIA_APURACAO AS CHAR) periodo, ${novas}
			g.CODIGO_RETORNO codigo_retorno, g.DESCRICAO_RETORNO descricao_retorno, g.RECIBO_RETORNO recibo, g.PROTOCOLO_RETORNO protocolo, g.NUMERO_LOTE lote,
			IF(g.CODIGO_RETORNO = '402', g.XML_RESPOSTA, '') xml_resposta, IF(IFNULL(g.XML_ENVIO, '') <> '' OR IFNULL(g.RECIBO_RETORNO, '') <> '', 1, 0) enviada,
			p.CODIGO conta_pagar, p.DOCUMENTO documento_pagar, p.VALOR valor, DATE_FORMAT(p.VENCIMENTO, '%Y-%m-%d') vencimento, IF(p.DATA_PGTO > '1900-01-01', 1, 0) paga
		FROM ${PRI()}.gnre g LEFT JOIN ${FIN()}.ct_pagar p ON p.CODIGO = g.CONTA_PAGAR_ID
		WHERE g.NOTA_FISCAL_ID = :nota ${guia ? 'AND g.ID = :guia' : ''} ORDER BY g.ID`, { nota: num(codigoNota), guia: num(guia) }, t);
	return lista.map(({ xml_resposta: xml, ...g }) => {
		const situacao = r.situacao(g);
		return { ...g, ...pagamento(xml), testes: r.emTestes(g), id: num(g.id), valor: g.valor === null ? null : num(g.valor), paga: num(g.paga) === 1, enviada: num(g.enviada) === 1,
			situacao, situacao_nome: r.SITUACOES[situacao], imposto_nome: r.IMPOSTOS[g.tipo_imposto] || '', motivo_sem_alterar: r.motivoSemAlterar(g) };
	});
}

/** Padrão da empresa para a UF de destino (parametro_gnre_padrao_estado), ou null. */
async function padraoDaUf(filial, uf, t = null) {
	const [p] = await b.consultar(`SELECT NULLIF(pe.RECEITA_GNRE_ID, 0) receita, NULLIF(pe.DOCUMENTO_GNRE_ID, 0) documento, NULLIF(pe.PRODUTO_GNRE_ID, 0) produto,
			NULLIF(pe.DETALHAMENTO_GNRE_ID, 0) detalhamento, pe.TRANSMITIR_INSCRICAO_ESTADUAL transmitir_ie
		FROM ${PRI()}.parametro_gnre_padrao_estado pe JOIN ${PRI()}.parametro_gnre pg ON pg.ID = pe.PARAMETRO_GNRE_ID
		WHERE pg.EMPRESA_ID = :filial AND pe.UF_DESTINO = :uf ORDER BY pe.ID LIMIT 1`, { filial: num(filial), uf }, t).catch(() => []);
	return p || null;
}

/** Cadastros da GNRE de uma UF (ou de todas, sem uf) para os selects. */
async function opcoes(uf = '') {
	const saida = {};
	for (const [chave, a] of Object.entries(r.AUXILIARES)) {
		const extra = chave === 'documento' ? ', (SELECT ce.TIPO_CAMPOEXTRA FROM campoextra_gnre ce WHERE ce.ID = x.CAMPOEXTRA_GNRE_ID) campo_extra'.replace('campoextra_gnre ce', `${PRI()}.campoextra_gnre ce`) : '';
		saida[chave] = await b.consultar(`SELECT x.ID id, x.UF uf, TRIM(x.CODIGO) codigo, TRIM(x.DESCRICAO) descricao${extra}
			FROM ${PRI()}.${a.tabela} x ${uf ? 'WHERE x.UF = :uf' : ''} ORDER BY x.UF, x.CODIGO, x.ID LIMIT 5000`, { uf }).catch(() => []);
	}
	return saida;
}

async function tiposPagamento(filial) {
	return b.consultar(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${FIN()}.tip_rece WHERE IFNULL(ATIVO, 'S') <> 'N' AND (IFNULL(FILIAL, 0) = 0 OR FILIAL = :filial) ORDER BY NOME LIMIT 2000`,
		{ filial: num(filial) }).catch(() => []);
}

/** O que a tela precisa: nota, guias gravadas, proposta (ou o motivo de não gerar) e as opções. */
async function abrir(codigoNota) {
	const n = await nota(codigoNota);
	if (!n) throw new ErroGnre(404, 'Faturamento não encontrado.');
	const [parametro] = await b.consultar(`SELECT AMBIENTE ambiente FROM ${PRI()}.parametro_gnre WHERE EMPRESA_ID = :f ORDER BY ID LIMIT 1`, { f: num(n.filial) }).catch(() => []);
	const producao = !!parametro && parametro.ambiente === 'PRODUCAO';
	const lista = (await guias(n.codigo)).map((g) => ({ ...g, motivo_sem_transmitir: r.motivoSemTransmitir(g, n.uf, producao), motivo_sem_consultar: r.motivoSemConsultar(g), motivo_sem_imprimir: r.motivoSemImprimir(g) }));
	const calculo = texto(n.calculo).toUpperCase();
	let motivo = r.motivoSemGuia(n);
	if (!motivo && lista.some((g) => g.tipo_imposto === calculo)) motivo = `Esta nota já tem a guia de ${r.IMPOSTOS[calculo]}.`;
	const padrao = motivo ? null : await padraoDaUf(n.filial, n.uf);
	const [centro] = num(n.centro_custo) ? await b.consultar(`SELECT TRIM(NOME) nome FROM ${PRI()}.centro_custo WHERE CODIGO = :c`, { c: num(n.centro_custo) }).catch(() => []) : [];
	const { mes, ano } = r.referenciaDaEmissao(n.emissao);
	return {
		nota: { codigo: num(n.codigo), filial: num(n.filial), descricao: descricaoNota(n), uf: n.uf, emissao: n.emissao, cliente: texto(n.cliente_nome) },
		ambiente: producao ? 'PRODUCAO' : 'HOMOLOGACAO', guias: lista, motivo,
		proposta: motivo ? null : {
			tipo_imposto: calculo, imposto_nome: r.IMPOSTOS[calculo], valor: r.valorDaGuia(calculo, n), documento_pagar: descricaoNota(n).slice(0, 30),
			vencimento: n.emissao, lancamento: n.emissao, centro_custo: num(n.centro_custo) || null, centro_custo_nome: centro ? centro.nome : '',
			receita: padrao && padrao.receita, documento: padrao && padrao.documento, produto: padrao && padrao.produto, detalhamento: padrao && padrao.detalhamento,
			transmitir_ie: padrao ? padrao.transmitir_ie : 'N', periodo: '0', mes_referencia: mes, ano_referencia: ano, data_despacho: '', padrao_uf: !!padrao,
		},
		opcoes: { ...(await opcoes(n.uf)), impostos: r.IMPOSTOS, periodos: r.PERIODOS, tipos_pagamento: await tiposPagamento(n.filial) },
	};
}

/** Confere receita, documento, produto e detalhamento: existem e são da UF. Devolve { erros, documento }. */
async function conferirAuxiliares(dados, uf, t = null, prefixo = '') {
	const erros = [];
	let campoExtra = '';
	for (const [chave, a] of Object.entries(r.AUXILIARES)) {
		if (!dados[chave]) continue;
		const [x] = await b.consultar(chave === 'documento'
			? `SELECT d.UF uf, ce.TIPO_CAMPOEXTRA campo_extra FROM ${PRI()}.${a.tabela} d LEFT JOIN ${PRI()}.campoextra_gnre ce ON ce.ID = d.CAMPOEXTRA_GNRE_ID WHERE d.ID = :id`
			: `SELECT UF uf FROM ${PRI()}.${a.tabela} WHERE ID = :id`, { id: dados[chave] }, t);
		if (!x) erros.push(`${prefixo}${a.nome} GNRE ${dados[chave]} não encontrado(a).`);
		else if (texto(x.uf) !== uf) erros.push(`${prefixo}${a.nome} GNRE é de ${x.uf}, e a UF da guia é ${uf || 'desconhecida'}.`);
		else if (chave === 'documento') campoExtra = texto(x.campo_extra);
	}
	return { erros, campoExtra };
}

const exigirDespacho = (dados, campoExtra) => (campoExtra === 'DATA_DESPACHO_ADUANEIRO' && !dados.data_despacho
	? ['Informe a data do despacho aduaneiro (exigida pelo documento de origem escolhido).'] : []);

const parametrosGravacao = (d) => ({
	imposto: d.tipo_imposto, receita: d.receita, documento: d.documento, produto: d.produto, detalhamento: d.detalhamento,
	ie: d.transmitir_ie, periodo: d.periodo, mes: d.mes_referencia, ano: d.ano_referencia, despacho: d.data_despacho,
});

/** Gera a conta a pagar e a guia. Devolve { guia, titulo } com o que foi gravado. */
async function gerar(codigoNota, corpo, { req }) {
	await exigirEstrutura();
	const n0 = await nota(codigoNota);
	if (!n0) throw new ErroGnre(404, 'Faturamento não encontrado.');
	const motivo = r.motivoSemGuia(n0);
	if (motivo) throw new ErroGnre(422, motivo, [motivo]);
	const calculo = texto(n0.calculo).toUpperCase();
	const { mes, ano } = r.referenciaDaEmissao(n0.emissao);
	// O imposto da guia nova é sempre o da transação: é dele que sai o valor
	const { dados, erros } = r.normalizarGuia({ ...corpo, tipo_imposto: calculo }, { periodo: '0', transmitir_ie: 'N', mes_referencia: mes, ano_referencia: ano });
	const aux = await conferirAuxiliares(dados, texto(n0.uf));
	erros.push(...aux.erros, ...exigirDespacho(dados, aux.campoExtra));

	const vencimento = r.dataValida(corpo.vencimento);
	const lancamento = corpo.lancamento === undefined || corpo.lancamento === '' ? n0.emissao : r.dataValida(corpo.lancamento);
	if (!lancamento) erros.push('A data de lançamento é inválida.');
	const documentoPagar = corpo.documento_pagar === undefined ? descricaoNota(n0) : texto(corpo.documento_pagar);
	if (!documentoPagar) erros.push('Informe o número do documento.');
	else if (documentoPagar.length > 30) erros.push('O número do documento tem no máximo 30 caracteres.');
	if (!(num(corpo.plano) > 0)) erros.push('Informe o plano financeiro.');
	if (!(num(corpo.tipo_pagamento) > 0)) erros.push('Informe o tipo de pagamento.');
	const titulo = {
		filial: num(n0.filial), fornecedor: num(corpo.fornecedor), valor: r.valorDaGuia(calculo, n0), vencimento, centro_custo: num(corpo.plano),
		depart: num(corpo.centro_custo), tipo_pagamento: num(corpo.tipo_pagamento), serie: num(n0.serie), parcela: 0, parcial: 'N', desconto: 0, juros: 0, valor_pago: 0,
		documento: documentoPagar, competencia: vencimento ? r.competencia(vencimento) : '',
	};
	// Regras do Contas a pagar: empresa liberada, fornecedor, centro de custo obrigatório, códigos que existem
	const cadastro = require('../../../controllers/financeiro/contas_pagar')._cadastro;
	erros.push(...await cadastro.validar(titulo, true, req));
	if (num(corpo.plano) > 0) {
		const [pl] = await b.consultar(`SELECT TIPO tipo, IFNULL(ATIVO, 'S') ativo FROM ${PRI()}.plano_financeiro WHERE CODIGO = :c`, { c: num(corpo.plano) });
		if (pl && pl.ativo === 'N') erros.push('O plano financeiro está inativo.');
		else if (pl && texto(pl.tipo).toUpperCase() !== 'O') erros.push('Escolha uma conta do plano financeiro, e não um grupo.');
	}
	if (erros.length) {
		const lista = [...new Set(erros)];
		throw new ErroGnre(422, `Corrija os campos:<br>- ${lista.join('<br>- ')}`, lista);
	}
	const teto = require('../../financeiro/teto_gastos');
	const bloqueios = await teto.conferir(req, [teto.doTitulo(titulo)]);
	if (bloqueios.length) throw new ErroGnre(403, new teto.ErroTetoGastos(bloqueios).mensagem, bloqueios, { teto_gastos: true });

	const historico = `PAGAMENTO REFERENTE A SUBSTITUIÇÃO TRIBUTÁRIA DO FATURAMENTO ${descricaoNota(n0)}, CLIENTE ${num(n0.cliente)}/${texto(n0.cliente_nome)}`;
	return b.emTransacao(null, async (t) => {
		// A nota travada impede duas guias iguais em gravações simultâneas
		const n = await nota(codigoNota, t, true);
		if (!n || r.motivoSemGuia(n) || r.valorDaGuia(texto(n.calculo).toUpperCase(), n) !== titulo.valor) {
			throw new ErroGnre(409, 'O faturamento mudou enquanto a guia era gerada. Abra a guia de novo e confira os dados.');
		}
		if ((await guias(codigoNota, { t })).some((g) => g.tipo_imposto === calculo)) throw new ErroGnre(409, `Esta nota já tem a guia de ${r.IMPOSTOS[calculo]}.`);
		// baixas-somente-leitura: título novo em aberto (VALOR_PAGO 0, sem data de pagamento nem caixa), como o desktop
		const codigo = await b.inserir(`INSERT INTO ${FIN()}.ct_pagar (FILIAL, DOCUMENTO, FORNECEDOR, VALOR, VENCIMENTO, HISTORICO, CENTRO_CUSTO, SERIE, DEPART, VALOR_PAGO, PARCIAL,
				PERC_MULTA, PERC_JUROS, DATA_LANCAMENTO, DESCONTO, JUROS, CHAVE_MVTO, PARCELA, ACEITE, TIPO_PAGAMENTO, COMPETENCIA, IMPRESSO, AGRUP_ORIGEM, AGRUP_DESTINO)
			VALUES (:filial, :documento, :fornecedor, :valor, :vencimento, :historico, :plano, :serie, :centro, 0, 'N', 0, 0, :lancamento, 0, 0, :nota, 0, ' ', :tipo, :competencia, 'N', 0, 0)`, {
			filial: titulo.filial, documento: titulo.documento, fornecedor: titulo.fornecedor, valor: titulo.valor, vencimento, historico: Buffer.from(historico, 'latin1'),
			plano: titulo.centro_custo, serie: titulo.serie, centro: titulo.depart, lancamento, nota: num(n.codigo), tipo: titulo.tipo_pagamento, competencia: titulo.competencia,
		}, t);
		const id = await b.inserir(`INSERT INTO ${PRI()}.gnre (NOTA_FISCAL_ID, CONTA_PAGAR_ID, TIPO_IMPOSTO, RECEITA_GNRE_ID, DOCUMENTO_GNRE_ID, PRODUTO_GNRE_ID, DETALHAMENTO_GNRE_ID,
				NUMERO_LOTE, TRANSMITIR_INSCRICAO_ESTADUAL, PERIODO_REFERENCIA_APURACAO, MES_REFERENCIA, ANO_REFERENCIA, DATA_DESPACHO_ADUANEIRO)
			VALUES (:nota, :conta, :imposto, :receita, :documento, :produto, :detalhamento, 0, :ie, :periodo, :mes, :ano, :despacho)`,
		{ nota: num(n.codigo), conta: num(codigo), ...parametrosGravacao(dados) }, t);
		const [guia] = await guias(codigoNota, { guia: id, t });
		return { guia, titulo: { codigo: num(codigo), ...titulo, historico, nota: descricaoNota(n) } };
	});
}

/** Altera os dados da guia ainda não autorizada (033.40). Devolve { antes, depois }. */
async function alterar(codigoNota, codigoGuia, corpo) {
	await exigirEstrutura();
	const n = await nota(codigoNota);
	if (!n) throw new ErroGnre(404, 'Faturamento não encontrado.');
	return b.emTransacao(null, async (t) => {
		await nota(codigoNota, t, true);
		const lista = await guias(codigoNota, { t });
		const antes = lista.find((g) => g.id === num(codigoGuia));
		if (!antes) throw new ErroGnre(404, 'Guia GNRE não encontrada nesta nota.');
		if (antes.motivo_sem_alterar) throw new ErroGnre(409, antes.motivo_sem_alterar);
		const { mes, ano } = r.referenciaDaEmissao(n.emissao);
		const { dados, erros } = r.normalizarGuia(corpo, { ...antes, mes_referencia: antes.mes_referencia || mes, ano_referencia: antes.ano_referencia || ano });
		const aux = await conferirAuxiliares(dados, texto(n.uf), t);
		erros.push(...aux.erros, ...exigirDespacho(dados, aux.campoExtra));
		if (erros.length) throw new ErroGnre(422, `Corrija os campos:<br>- ${erros.join('<br>- ')}`, erros);
		if (lista.some((g) => g.id !== antes.id && g.tipo_imposto === dados.tipo_imposto)) throw new ErroGnre(409, `Esta nota já tem outra guia de ${r.IMPOSTOS[dados.tipo_imposto]}.`);
		await b.executar(`UPDATE ${PRI()}.gnre SET TIPO_IMPOSTO = :imposto, RECEITA_GNRE_ID = :receita, DOCUMENTO_GNRE_ID = :documento, PRODUTO_GNRE_ID = :produto,
				DETALHAMENTO_GNRE_ID = :detalhamento, TRANSMITIR_INSCRICAO_ESTADUAL = :ie, PERIODO_REFERENCIA_APURACAO = :periodo, MES_REFERENCIA = :mes, ANO_REFERENCIA = :ano,
				DATA_DESPACHO_ADUANEIRO = :despacho WHERE ID = :id`, { id: antes.id, ...parametrosGravacao(dados) }, t);
		const [depois] = await guias(codigoNota, { guia: antes.id, t });
		return { antes, depois };
	});
}

module.exports = { ErroGnre, abrir, gerar, alterar, nota, descricaoNota, guias, opcoes, conferirAuxiliares, estrutura, exigirEstrutura };
