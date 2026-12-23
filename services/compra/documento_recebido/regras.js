const { ler, primeiro, filho, todos, valor } = require('../../vendas/impressao_faturamento/danfe/xml');
const conemb = require('../../compras/conemb/regras');

/*
 * Regras puras (sem banco) do lançamento da entrada a partir de Documentos recebidos (entrega 4 da nota de entrada,
 * decisão 17 de 22/12/2026; docs/nota_entrada/04_documentos_recebidos.md): quando o documento pode ser lançado e, no
 * CT-e, a leitura do XML e o que vai para cad_nf, mvto_cte e ct_pagar (SAX desktop: VENDAS/u_consultaManifestoCTE.pas
 * btnFaturarClick e a importação do CT-e em VENDAS/NF.pas).
 */

const { r2, competencia } = conemb;
const digitos = (v) => String(v ?? '').replace(/\D/g, '');
const numero = (v) => Number(v) || 0;
const latin1 = (v, max) => String(v ?? '').replace(/[^\u0000-ÿ]/g, '?').trim().slice(0, max);
const docDe = (no) => digitos(valor(no, 'CNPJ') || valor(no, 'CPF'));

class ErroLancamento extends Error {
	constructor(status, mensagem, extra = {}) {
		super(mensagem);
		this.status = status;
		Object.assign(this, extra);
	}
}

const SEM_XML = {
	NFE: 'O XML completo desta NF-e ainda não está gravado. Use "Baixar o XML completo da SEFAZ" antes (exige a ciência ou a confirmação da operação).',
	CTE: 'O XML completo deste CT-e não está gravado.',
};

/** Motivo de o documento não poder ser lançado ('' = pode). d: { tipo, situacao, situacao_manifesto }. */
function motivoParaNaoLancar(d) {
	const qual = d.tipo === 'CTE' ? 'O CT-e' : 'A NF-e';
	const a = d.tipo === 'CTE' ? 'o' : 'a';
	if (d.situacao === 'C') return `${qual} foi cancelad${a} pelo emitente.`;
	if (d.situacao === 'D') return `${qual} teve o uso denegado.`;
	const sit = Number(d.situacao_manifesto) || 0;
	if (d.tipo === 'CTE') return sit === 3 ? 'O CT-e foi manifestado como prestação do serviço em desacordo.' : '';
	if (sit === 3) return 'A NF-e foi manifestada como desconhecimento da operação.';
	if (sit === 4) return 'A NF-e foi manifestada como operação não realizada.';
	return '';
}

/* ------------------------------------------------------------------ XML do CT-e */

// cUnid da carga, com os nomes que o desktop grava em mvto_cte.ITEM_UNIDCTE
const UNIDADES = { '00': 'M3', '01': 'KG', '02': 'TON', '03': 'UND', '04': 'LT', '05': 'MMBTU' };
const PAPEIS = ['rem', 'exped', 'receb', 'dest'];

function lerCte(xml) {
	let raiz;
	try { raiz = ler(xml); } catch (e) { throw new ErroLancamento(422, `O XML do CT-e não pôde ser lido (${e.message}).`); }
	const inf = primeiro(raiz, 'infCte');
	if (!inf) throw new ErroLancamento(422, 'O XML gravado não é de um CT-e.');
	const ide = filho(inf, 'ide');
	const norm = filho(inf, 'infCTeNorm');
	const carga = primeiro(norm, 'infCarga');
	const prest = filho(inf, 'vPrest');
	const icms = primeiro(filho(inf, 'imp'), 'ICMS');
	const g = icms && icms.filhos[0];
	const imposto = (nome) => numero(valor(g, nome) || valor(g, `${nome}OutraUF`));
	const toma = primeiro(ide, 'toma3') || primeiro(ide, 'toma03');
	const outro = primeiro(ide, 'toma4') || primeiro(ide, 'toma04');
	const papel = toma ? PAPEIS[Number(valor(toma, 'toma'))] || '' : '';
	const pessoa = (no) => (no ? { nome: valor(no, 'xNome'), documento: docDe(no) } : null);
	const seguro = primeiro(norm, 'seg');
	const complementado = primeiro(inf, 'infCteComp');
	const doc = primeiro(norm, 'infDoc');
	return {
		chave: digitos(inf.atributos.Id), numero: numero(valor(ide, 'nCT')), codigo_numerico: digitos(valor(ide, 'cCT')), serie: valor(ide, 'serie'),
		emissao: valor(ide, 'dhEmi').slice(0, 10), cfop: digitos(valor(ide, 'CFOP')), tipo: numero(valor(ide, 'tpCTe')), protocolo: digitos(valor(primeiro(raiz, 'infProt'), 'nProt')),
		origem: [valor(ide, 'xMunIni'), valor(ide, 'UFIni')].filter(Boolean).join('-'), destino: [valor(ide, 'xMunFim'), valor(ide, 'UFFim')].filter(Boolean).join('-'),
		emitente: pessoa(filho(inf, 'emit')), remetente: pessoa(filho(inf, 'rem')), destinatario: pessoa(filho(inf, 'dest')),
		tomador: { papel: papel || (outro ? 'outros' : ''), ...(pessoa(papel ? filho(inf, papel) : outro) || { nome: '', documento: '' }) },
		valor_prestacao: numero(valor(prest, 'vTPrest')), valor_receber: numero(valor(prest, 'vRec')),
		componentes: todos(prest, 'Comp').map((c) => ({ nome: valor(c, 'xNome'), valor: numero(valor(c, 'vComp')) })),
		carga: {
			valor: numero(valor(carga, 'vCarga')), produto: valor(carga, 'proPred'),
			medidas: todos(carga, 'infQ').map((q) => ({ unidade: UNIDADES[valor(q, 'cUnid')] || '', tipo: valor(q, 'tpMed'), quantidade: numero(valor(q, 'qCarga')) })),
		},
		icms: { cst: valor(g, 'CST').slice(0, 2), base: imposto('vBC'), aliquota: imposto('pICMS'), valor: imposto('vICMS') },
		rntrc: valor(primeiro(norm, 'rodo'), 'RNTRC'), seguro: { nome: valor(seguro, 'xSeg'), apolice: valor(seguro, 'nApol'), valor: numero(valor(seguro, 'vCarga')) },
		documentos: [...new Set([
			...(complementado ? [digitos(valor(complementado, 'chCTe') || valor(complementado, 'chave'))] : []),
			...todos(doc, 'infNFe').map((n) => digitos(valor(n, 'chave'))),
		])].filter((c) => c.length === 44),
	};
}

/** Total da nota: o valor a receber, como o desktop; zerado no XML, vale o da prestação. */
const valorFrete = (c) => r2(c.valor_receber || c.valor_prestacao);

/**
 * CFOP da entrada: relação da transação (pelo final do CFOP do CT-e); sem ela, o CFOP escolhido; sem escolha, o próprio
 * final. O 1º dígito acompanha o do CT-e: 5 → 1 (dentro do estado), 6 → 2, 7 → 3.
 */
function cfopDoFrete(cfopXml, relacao, escolhido = '') {
	const c = digitos(cfopXml);
	const prefixo = { 5: '1', 6: '2', 7: '3' }[c[0]];
	const final = c.slice(-3);
	const e = digitos(escolhido);
	if (!prefixo || c.length !== 4) return e.length === 4 ? `${e[0]}.${e.slice(1)}` : '';
	return `${prefixo}.${relacao.get(Number(final)) || (e.length >= 3 ? e.slice(-3) : final)}`;
}

/** O que impede (erros) e o que só merece atenção (avisos). */
function conferirCte(c, { emitente, remetente, destinatario, cnpjEmpresa, cfop }) {
	const erros = [];
	const avisos = [];
	if (!c.numero || !/^\d{4}-\d{2}-\d{2}$/.test(c.emissao)) erros.push('O XML do CT-e está sem o número ou a data de emissão.');
	if (c.tipo === 2) erros.push('É um CT-e de anulação: não gera frete a pagar.');
	else if (!(valorFrete(c) > 0)) erros.push('O CT-e não tem valor a pagar.');
	if (!emitente) erros.push(`A transportadora ${c.emitente ? `${c.emitente.nome} ` : ''}não está cadastrada como fornecedor.`);
	else if (!emitente.ativo) erros.push(`O fornecedor ${emitente.codigo} - ${emitente.nome} está inativo.`);
	if (!cfop) erros.push('Escolha o CFOP: o do CT-e não tem correspondente de entrada.');
	if (c.tipo === 1) avisos.push('É um CT-e complementar: o valor soma ao do CT-e original.');
	if (c.tipo === 3) avisos.push('É um CT-e de substituição: confira se o CT-e substituído já foi lançado.');
	if (!remetente) avisos.push('O remetente não está cadastrado como fornecedor: a nota fica sem ele.');
	if (!destinatario) avisos.push('O destinatário não está cadastrado como cliente: a nota fica sem ele.');
	const outroTomador = c.tomador.documento !== digitos(cnpjEmpresa);
	return { erros, avisos, confirmar: outroTomador ? `Quem paga este frete é ${c.tomador.nome || 'outra empresa'}, e não a empresa do documento.` : '' };
}

/* ------------------------------------------------------------------ o que é gravado */

/** Linhas de mvto_cte como o desktop: componentes do frete (S) e medidas da carga (P), cada grupo numerado a partir de 1. */
function movimentos(c, aliquota) {
	return [
		...c.componentes.map((x, i) => ({ ITEM: i + 1, ENT_SAI: 'X', TIPO: 'S', PRODUTO: latin1(x.nome, 255), VALOR_UNITARIO: r2(x.valor) })),
		...c.carga.medidas.map((m, i) => ({
			ITEM: i + 1, ENT_SAI: 'X', TIPO: 'P', PRODUTO: latin1(m.tipo, 255), VALOR_UNITARIO: 0, ITEM_UNIDCTE: m.unidade, CARGACTE: m.quantidade, ALIQ_ICMS: aliquota, CST: c.icms.cst,
		})),
	];
}

const diasEntre = (de, ate) => Math.max(0, Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86400000));

/** Colunas de cad_nf. O ICMS só entra quando a transação credita o tributo (CREDITAR_TRIBUTO), como o desktop. */
function colunasNota({ c, dados, transacao, serie, emitente, remetente, destinatario, cfop, usuarioId, agora }) {
	const total = valorFrete(c);
	const credita = transacao.credita_icms;
	const endereco = emitente.endereco;
	const financeiro = transacao.gera_financeiro;
	return {
		FILIAL: dados.empresa, SERIE: serie.codigo, NUMERO_NF: c.numero, TRANSACAO: transacao.codigo, CHAVE_NFE: c.chave, PROTOCOLO_NFE: c.protocolo || 0,
		SITUACAO_NFE: 'N', CANCELADA: 'N', CLI_FOR: 'F', CODIGO_CLI_FOR: emitente.codigo, VEND1: usuarioId, USUARIO_FATURAMENTO_ID: usuarioId,
		ENDERECO_CLI_FOR: endereco.endereco, NUMERO_CLI_FOR: endereco.numero, COMPLEMENTO_CLI_FOR: endereco.complemento, BAIRRO_CLI_FOR: endereco.bairro,
		CIDADE_CLI_FOR: endereco.cidade, ESTADO_CLI_FOR: endereco.estado, CEP_CLI_FOR: endereco.cep, CODIGO_IBGE_CLI_FOR: endereco.ibge,
		CFOP: cfop, TABELA: 'C', TOTAL_PRODUTOS: 0, VALOR_FRETE: total, TOTAL_NF: total, FRETE: c.tomador.papel === 'rem' ? 'C' : 'F',
		BASE_ICMS: credita ? r2(c.icms.base) : 0, VALOR_ICMS: credita ? r2(c.icms.valor) : 0, TRAT_TRIBUT: `0${c.icms.cst || '90'}`, CST_CTE: c.icms.cst || '90',
		CENTRO_CUSTO: dados.plano || 0, DEPART: dados.centro_custo || 0, DATA_EMISSAO: c.emissao, DATA_SAIDA_ENTRADA: dados.entrada, HORA_SAIDA_ENTRADA: agora.slice(11),
		DATA_CADASTRO: agora, COMPETENCIA: competencia(dados.entrada), DATA_REFER: 'C', QTDE_PARCELAS: financeiro ? 1 : 0, PRAZO_MEDIO: financeiro ? diasEntre(agora.slice(0, 10), dados.vencimento) : 0,
		ID_EMITENTE: emitente.codigo, ID_REMETENTE: remetente ? remetente.codigo : 0, ID_DESTINATARIO_CLIENTE: destinatario ? destinatario.codigo : 0,
		CALCULO_FRETE_ORIGEM: latin1(c.origem, 100), CALCULO_FRETE_DESTINO: latin1(c.destino, 100), CTE_TIPO: c.tipo, CTE_NUMERO: c.codigo_numerico || c.numero,
		CODIGO_NUMERO_CHAVE_CTE: c.codigo_numerico || String(c.numero), VALOR_CARGA_CTE: Math.min(r2(c.carga.valor), 99999999.99), CTE_PRODUTO_PREDOMINANTE: latin1(c.carga.produto, 100),
		NUMERO_RNTC: latin1(c.rntrc, 50), SEGURADORA_CTE: latin1(c.seguro.nome, 100), APOLICE_SEGURO_CTE: latin1(c.seguro.apolice, 50), VALOR_SEGURO_CTE: Math.min(r2(c.seguro.valor), 99999999.99),
		ATUALIZAR_CUSTO_MEDIO: 'N', PEDIDO: 0, NF_DEVOLVIDA: 0, INDICE_MOEDA: 1,
	};
}

/** Documento do título como o desktop: TR-013213203/01-01. */
const documentoTitulo = (serie, n) => `${String(serie || '').trim()}-${String(n).padStart(9, '0')}/01-01`.slice(0, 30);

module.exports = { ErroLancamento, SEM_XML, motivoParaNaoLancar, lerCte, valorFrete, cfopDoFrete, conferirCte, movimentos, colunasNota, documentoTitulo, digitos };
