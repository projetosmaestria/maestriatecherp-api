const { QueryTypes } = require('sequelize');
const db_principal = require('../databases/sq_principal');
const bancoEmpresa = require('./banco_empresa');
const filiais = require('./filiais_usuario');

/*
 * Cartão "Link de pagamento" do tipo de recebimento (financeiro.tip_rece, colunas INCREAZY*, do SAX desktop: aba XKEY
 * Pagamentos do CadTipo.pas): se o tipo gera link no XKEY Pagamentos, com quais formas, em quantas parcelas, por quanto tempo
 * e em que conta o dinheiro entra. Só aparece (cadastro, colunas e filtros) com a integração ligada em alguma empresa liberada
 * ao usuário (regra dos campos de integração do CLAUDE.md).
 *
 * Só é gravado quando vem no corpo (link_pagamento: { ... }); quem não envia mantém o que está gravado. Desligar o link
 * mantém as formas e as contas, para ligar de novo sem refazer.
 */

const FORMAS = [['pix', 'INCREAZY_PIX', 'PIX'], ['boleto', 'INCREAZY_BOLETO', 'Boleto'], ['debito', 'INCREAZY_DEBITO', 'Cartão de débito'], ['credito', 'INCREAZY_CREDITO', 'Cartão de crédito']];
const ROTULOS = {
	link_ativo: 'Link de pagamento', link_formas: 'Formas de pagamento do link', link_parcelas: 'Parcelas do cartão no link', link_validade: 'Validade do link',
	link_conta_cartao: 'Conta do cartão no link', link_conta_pix: 'Conta do PIX e do boleto no link',
};
const MAX_PARCELAS = 99;
const MAX_VALIDADE = 9999;

const FIN = () => bancoEmpresa.banco('financeiro');
const semEstrutura = (e) => /ER_NO_SUCH_TABLE|ER_BAD_FIELD_ERROR|doesn't exist|Unknown column/i.test(`${(e && e.original && e.original.code) || ''} ${(e && e.message) || ''}`);
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? Number(v) : NaN);

/** Confere o link_pagamento do corpo: { veio, valor, problemas }. */
async function doCorpo(body) {
	if (!body || !body.link_pagamento || typeof body.link_pagamento !== 'object') return { veio: false, valor: null, problemas: [] };
	const l = body.link_pagamento;
	if (l.ativo !== 'S') return { veio: true, valor: { ativo: 'N' }, problemas: [] };
	const problemas = [];
	const valor = { ativo: 'S', unidade: l.unidade === 'MINUTO' ? 'MINUTO' : 'DIA', parcelas: 0, conta_cartao: null, conta_pix: null };
	FORMAS.forEach(([f]) => { valor[f] = l[f] === 'S' ? 'S' : 'N'; });
	const cartao = valor.debito === 'S' || valor.credito === 'S';
	const pix = valor.pix === 'S' || valor.boleto === 'S';
	if (!cartao && !pix) problemas.push('Link de pagamento: marque ao menos uma forma de pagamento');
	valor.validade = inteiro(l.validade);
	if (!(valor.validade >= 1 && valor.validade <= MAX_VALIDADE)) problemas.push(`Link de pagamento: a validade deve ser um número inteiro de 1 a ${MAX_VALIDADE}`);
	if (cartao) {
		valor.parcelas = valor.credito === 'S' ? inteiro(l.parcelas) : 1;
		if (!(valor.parcelas >= 1 && valor.parcelas <= MAX_PARCELAS)) problemas.push(`Link de pagamento: as parcelas do cartão devem ser um número inteiro de 1 a ${MAX_PARCELAS}`);
	}
	for (const [usa, campo, rotulo] of [[cartao, 'conta_cartao', 'conta que recebe o cartão'], [pix, 'conta_pix', 'conta que recebe o PIX e o boleto']]) {
		if (!usa) continue;
		const codigo = inteiro(l[campo]);
		if (!(codigo > 0)) { problemas.push(`Link de pagamento: informe a ${rotulo}`); continue; }
		const [c] = await consultar(`SELECT TIPO_CONTA AS tipo FROM ${FIN()}.ct_mvto WHERE CODIGO = :codigo`, { codigo });
		if (!c) problemas.push(`Link de pagamento: conta ${codigo} não encontrada`);
		else if (c.tipo === 'C') problemas.push(`Link de pagamento: a ${rotulo} não pode ser uma conta de cartão`);
		else valor[campo] = codigo;
	}
	return { veio: true, valor, problemas };
}

/** Empresas com o XKEY Pagamentos ligado; base sem a tabela: nenhuma. */
async function empresasAtivas() {
	try {
		return (await consultar(`SELECT DISTINCT EMPRESA_ID AS e FROM ${bancoEmpresa.banco('principal')}.integracao_increazy WHERE ATIVOECOMMERCE = 'S'`)).map((l) => Number(l.e)).filter(Boolean);
	} catch (e) {
		if (semEstrutura(e)) return [];
		throw e;
	}
}

/** Alguma empresa liberada ao usuário tem o XKEY Pagamentos ligado. */
async function integracaoAtiva(req) {
	const ativas = await empresasAtivas();
	if (!ativas.length) return false;
	const permitidas = await filiais.permitidas(req);
	return ativas.some((e) => permitidas === null || permitidas.includes(e));
}

/** Para o `permitido` dos catálogos: itens com `xkeyPagamentos: true` só com a integração ligada. */
async function permitido(req) {
	const ativa = await integracaoAtiva(req).catch(() => false);
	return (chave, c) => ativa || !(c && c.xkeyPagamentos);
}

/** Dados do cartão para a tela (null na base sem as colunas). */
async function ler(codigo) {
	const conta = (coluna) => `(SELECT TRIM(c.NOME) FROM ${FIN()}.ct_mvto c WHERE c.CODIGO = t.${coluna})`;
	try {
		const [l] = await consultar(`SELECT IFNULL(t.INCREAZY, 'N') AS ativo, ${FORMAS.map(([f, col]) => `IFNULL(t.${col}, 'N') AS ${f}`).join(', ')}, IFNULL(t.INCREAZY_PARCELAS, 1) AS parcelas,
				IFNULL(t.INCREAZY_VALIDADE, 1) AS validade, IFNULL(t.INCREAZY_DIAS_MINUTOS, 'DIA') AS unidade, IFNULL(t.INCREAZY_CONTA_CREDDEB, 0) AS conta_cartao,
				IFNULL(t.INCREAZY_CONTA_PIXBOLETO, 0) AS conta_pix, ${conta('INCREAZY_CONTA_CREDDEB')} AS nome_conta_cartao, ${conta('INCREAZY_CONTA_PIXBOLETO')} AS nome_conta_pix
			FROM ${FIN()}.tip_rece t WHERE t.CODIGO = :codigo`, { codigo: Number(codigo) || 0 });
		if (!l) return null;
		return { ...l, parcelas: Number(l.parcelas) || 0, validade: Number(l.validade) || 0, conta_cartao: Number(l.conta_cartao) || null, conta_pix: Number(l.conta_pix) || null };
	} catch (e) {
		if (semEstrutura(e)) return null;
		throw e;
	}
}

/** Grava o que doCorpo() conferiu. */
async function gravar(codigo, v) {
	const atualizar = (sets, valores) => db_principal.query(`UPDATE ${FIN()}.tip_rece SET ${sets} WHERE CODIGO = :codigo`, { type: QueryTypes.UPDATE, replacements: { codigo: Number(codigo), ...valores } });
	try {
		if (v.ativo !== 'S') await atualizar("INCREAZY = 'N'", {});
		else {
			await atualizar(`INCREAZY = 'S', ${FORMAS.map(([f, col]) => `${col} = :${f}`).join(', ')}, INCREAZY_PARCELAS = :parcelas, INCREAZY_VALIDADE = :validade,
				INCREAZY_DIAS_MINUTOS = :unidade, INCREAZY_CONTA_CREDDEB = :conta_cartao, INCREAZY_CONTA_PIXBOLETO = :conta_pix`, v);
		}
		return true;
	} catch (e) {
		if (semEstrutura(e)) { console.warn('tip_rece sem as colunas INCREAZY: o link de pagamento do tipo de recebimento não foi gravado.'); return false; }
		throw e;
	}
}

/** Campos do cartão para o histórico de alterações. */
function paraLog(l) {
	if (!l) return {};
	const ativo = l.ativo === 'S';
	const conta = (codigo, nome) => (codigo ? `${codigo}${nome ? ` - ${nome}` : ''}` : '');
	return {
		link_ativo: ativo ? 'Sim' : 'Não', link_formas: FORMAS.filter(([f]) => l[f] === 'S').map(([, , nome]) => nome).join(', '), link_parcelas: l.parcelas || '',
		link_validade: l.validade ? `${l.validade} ${l.unidade === 'MINUTO' ? 'minuto(s)' : 'dia(s)'}` : '',
		link_conta_cartao: conta(l.conta_cartao, l.nome_conta_cartao), link_conta_pix: conta(l.conta_pix, l.nome_conta_pix),
	};
}

module.exports = { ROTULOS, FORMAS, doCorpo, empresasAtivas, integracaoAtiva, permitido, ler, gravar, paraLog };
