const { QueryTypes } = require('sequelize');
const db_principal = require('../databases/sq_principal');
const bancoEmpresa = require('./banco_empresa');
const filiais = require('./filiais_usuario');

/*
 * Cartão "BB Pay" do tipo de recebimento (financeiro.tip_rece, colunas BBPAY*, do SAX desktop: aba BBpay do
 * CadTipoRecebimento.pas): se o tipo gera link no BB Pay, com PIX e/ou boleto, em qual convênio, por quanto tempo e em que
 * conta o pagamento entra. Só aparece (cadastro, colunas e filtros) com a integração ligada em alguma empresa liberada ao
 * usuário. Crédito, débito e parcelas ficam escondidos no desktop: aqui não aparecem e o que estiver gravado é mantido.
 *
 * Só é gravado quando vem no corpo (bbpay: { ... }); quem não envia mantém o que está gravado. Desligar mantém os demais
 * campos, para ligar de novo sem refazer.
 */

const FORMAS = [['pix', 'BBPAY_PIX', 'PIX'], ['boleto', 'BBPAY_BOLETO', 'Boleto']];
const ROTULOS = {
	bbpay_ativo: 'BB Pay', bbpay_formas: 'Formas de pagamento do BB Pay', bbpay_convenio: 'Convênio do BB Pay', bbpay_validade: 'Validade do link do BB Pay', bbpay_conta: 'Conta do BB Pay',
};
const MAX_VALIDADE = 9999;
const MAX_CONVENIO = 2147483647;

const FIN = () => bancoEmpresa.banco('financeiro');
const semEstrutura = (e) => /ER_NO_SUCH_TABLE|ER_BAD_FIELD_ERROR|doesn't exist|Unknown column/i.test(`${(e && e.original && e.original.code) || ''} ${(e && e.message) || ''}`);
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? Number(v) : NaN);

/** Confere o bbpay do corpo: { veio, valor, problemas }. */
async function doCorpo(body) {
	if (!body || !body.bbpay || typeof body.bbpay !== 'object') return { veio: false, valor: null, problemas: [] };
	const l = body.bbpay;
	if (l.ativo !== 'S') return { veio: true, valor: { ativo: 'N' }, problemas: [] };
	const problemas = [];
	const valor = { ativo: 'S', unidade: l.unidade === 'MINUTO' ? 'MINUTO' : 'DIA', convenio: inteiro(l.convenio), validade: inteiro(l.validade), conta: inteiro(l.conta) };
	FORMAS.forEach(([f]) => { valor[f] = l[f] === 'S' ? 'S' : 'N'; });
	if (valor.pix !== 'S' && valor.boleto !== 'S') problemas.push('BB Pay: marque PIX, boleto ou os dois');
	if (!(valor.convenio >= 1 && valor.convenio <= MAX_CONVENIO)) problemas.push('BB Pay: informe o número do convênio (só números)');
	if (!(valor.validade >= 1 && valor.validade <= MAX_VALIDADE)) problemas.push(`BB Pay: a validade deve ser um número inteiro de 1 a ${MAX_VALIDADE}`);
	if (!(valor.conta > 0)) problemas.push('BB Pay: informe a conta que recebe o pagamento');
	else {
		const [c] = await consultar(`SELECT TIPO_CONTA AS tipo FROM ${FIN()}.ct_mvto WHERE CODIGO = :codigo`, { codigo: valor.conta });
		if (!c) problemas.push(`BB Pay: conta ${valor.conta} não encontrada`);
		else if (c.tipo === 'C') problemas.push('BB Pay: a conta que recebe o pagamento não pode ser do tipo Caixa');
	}
	return { veio: true, valor, problemas };
}

/** Empresas com o BB Pay ligado; base sem a tabela: nenhuma. */
async function empresasAtivas() {
	try {
		return (await consultar(`SELECT DISTINCT EMPRESA_ID AS e FROM ${bancoEmpresa.banco('principal')}.integracao_bbpay WHERE ATIVO = 'S'`)).map((l) => Number(l.e)).filter(Boolean);
	} catch (e) {
		if (semEstrutura(e)) return [];
		throw e;
	}
}

/** Alguma empresa liberada ao usuário tem o BB Pay ligado. */
async function integracaoAtiva(req) {
	const ativas = await empresasAtivas();
	if (!ativas.length) return false;
	const permitidas = await filiais.permitidas(req);
	return ativas.some((e) => permitidas === null || permitidas.includes(e));
}

/** Para o `permitido` dos catálogos: itens com `bbpay: true` só com a integração ligada. */
async function permitido(req) {
	const ativa = await integracaoAtiva(req).catch(() => false);
	return (chave, c) => ativa || !(c && c.bbpay);
}

/** Dados do cartão para a tela (null na base sem as colunas). */
async function ler(codigo) {
	try {
		const [l] = await consultar(`SELECT IFNULL(t.BBPAY, 'N') AS ativo, ${FORMAS.map(([f, col]) => `IFNULL(t.${col}, 'N') AS ${f}`).join(', ')}, IFNULL(t.BBPAY_CONVENIO, 0) AS convenio,
				IFNULL(t.BBPAY_VALIDADE, 1) AS validade, IFNULL(t.BBPAY_DIAS_MINUTOS, 'DIA') AS unidade, IFNULL(t.BBPAY_CONTA_PIXBOLETO, 0) AS conta,
				(SELECT TRIM(c.NOME) FROM ${FIN()}.ct_mvto c WHERE c.CODIGO = t.BBPAY_CONTA_PIXBOLETO) AS nome_conta
			FROM ${FIN()}.tip_rece t WHERE t.CODIGO = :codigo`, { codigo: Number(codigo) || 0 });
		if (!l) return null;
		return { ...l, convenio: Number(l.convenio) || null, validade: Number(l.validade) || 0, conta: Number(l.conta) || null };
	} catch (e) {
		if (semEstrutura(e)) return null;
		throw e;
	}
}

/** Grava o que doCorpo() conferiu. */
async function gravar(codigo, v) {
	const atualizar = (sets, valores) => db_principal.query(`UPDATE ${FIN()}.tip_rece SET ${sets} WHERE CODIGO = :codigo`, { type: QueryTypes.UPDATE, replacements: { codigo: Number(codigo), ...valores } });
	try {
		if (v.ativo !== 'S') await atualizar("BBPAY = 'N'", {});
		else {
			await atualizar(`BBPAY = 'S', ${FORMAS.map(([f, col]) => `${col} = :${f}`).join(', ')}, BBPAY_CONVENIO = :convenio, BBPAY_VALIDADE = :validade,
				BBPAY_DIAS_MINUTOS = :unidade, BBPAY_CONTA_PIXBOLETO = :conta`, v);
		}
		return true;
	} catch (e) {
		if (semEstrutura(e)) { console.warn('tip_rece sem as colunas BBPAY: o BB Pay do tipo de recebimento não foi gravado.'); return false; }
		throw e;
	}
}

/** Campos do cartão para o histórico de alterações. */
function paraLog(l) {
	if (!l) return {};
	return {
		bbpay_ativo: l.ativo === 'S' ? 'Sim' : 'Não', bbpay_formas: FORMAS.filter(([f]) => l[f] === 'S').map(([, , nome]) => nome).join(', '), bbpay_convenio: l.convenio || '',
		bbpay_validade: l.validade ? `${l.validade} ${l.unidade === 'MINUTO' ? 'minuto(s)' : 'dia(s)'}` : '', bbpay_conta: l.conta ? `${l.conta}${l.nome_conta ? ` - ${l.nome_conta}` : ''}` : '',
	};
}

module.exports = { ROTULOS, FORMAS, doCorpo, empresasAtivas, integracaoAtiva, permitido, ler, gravar, paraLog };
