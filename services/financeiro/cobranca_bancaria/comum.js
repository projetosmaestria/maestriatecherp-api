const b = require('../baixa/banco');

/*
 * Peças comuns do motor de cobrança registrada (services/financeiro/cobranca_bancaria): acesso ao banco (o mesmo do
 * serviço de baixa, para rodar na transação de quem chama), nomes das tabelas, erro com status HTTP e utilitários.
 */

const T = {
	convenio: () => `${b.FIN()}.cobranca_convenio`,
	titulo: () => `${b.FIN()}.cobranca_titulo`,
	fila: () => `${b.FIN()}.cobranca_fila`,
	evento: () => `${b.FIN()}.cobranca_evento`,
	remessa: () => `${b.FIN()}.cobranca_remessa`,
	remessaItem: () => `${b.FIN()}.cobranca_remessa_item`,
	retorno: () => `${b.FIN()}.cobranca_retorno`,
	receber: () => `${b.FIN()}.ct_receb`,
	tipo: () => `${b.FIN()}.tip_rece`,
	conta: () => `${b.FIN()}.ct_mvto`,
	pix: () => `${b.FIN()}.conta_receber_pix`,
	cliente: () => `${b.PUB()}.cad_clie`,
	empresa: () => `${b.PRI()}.empresas`,
};

class ErroCobranca extends Error {
	constructor(status, mensagem, extra = {}) {
		super(mensagem);
		this.status = status;
		Object.assign(this, extra);
	}
}

const texto = (v) => String(v ?? '').trim();
const digitos = (v) => String(v ?? '').replace(/\D/g, '');
const n = (v) => Number(v) || 0;
const sn = (v, padrao = 'N') => (String(v ?? padrao).trim().toUpperCase() === 'S' ? 'S' : 'N');
/** Corta no tamanho aceito pelo banco (como o desktop), sem espaços sobrando. */
const cortar = (v, max) => texto(v).replace(/\s+/g, ' ').slice(0, max).trim();
/** Texto sem acentos e só com caracteres imprimíveis (o banco recusa alguns caracteres especiais). */
const semAcento = (v) => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x20-\x7E]/g, ' ');

const p2 = (x) => String(x).padStart(2, '0');
function agoraTexto(d = new Date()) {
	return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
}
const hoje = (d = new Date()) => agoraTexto(d).slice(0, 10);
/** Soma dias a uma data AAAA-MM-DD (sem fuso). */
function somarDias(data, dias) {
	const d = new Date(`${String(data).slice(0, 10)}T12:00:00Z`);
	d.setUTCDate(d.getUTCDate() + dias);
	return d.toISOString().slice(0, 10);
}
/** Data AAAA-MM-DD de um valor do banco (Date ou texto); '' para vazio/zerado. */
function data(v) {
	if (!v) return '';
	if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : `${v.getFullYear()}-${p2(v.getMonth() + 1)}-${p2(v.getDate())}`;
	const t = String(v).slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && t > '1900-01-01' ? t : '';
}

/** Erro "tabela não existe" (script_cobranca_bancaria.sql ainda não aplicado na empresa). */
const semTabela = (e) => /ER_NO_SUCH_TABLE|doesn't exist/.test(String((e && (e.code || '')) + ' ' + (e && e.message)));
const semColuna = (e) => /ER_BAD_FIELD_ERROR|Unknown column/.test(String((e && (e.code || '')) + ' ' + (e && e.message)));

/** Canal por arquivo (remessa e retorno): CNAB240 ou CNAB400, conforme o banco. */
const ehArquivo = (canal) => /^CNAB(240|400)$/.test(String(canal || ''));
/** "CNAB240" → "CNAB 240" (textos das telas e mensagens). */
const nomeCanal = (canal) => String(canal || '').replace(/^CNAB(\d+)$/, 'CNAB $1');
/** Layout do canal no perfil do banco (perfil.cnab240 ou perfil.cnab400); null quando o banco não tem. */
const layoutDe = (perfil, canal) => (ehArquivo(canal) && perfil && perfil[String(canal).toLowerCase()]) || null;

module.exports = { ehArquivo, nomeCanal, layoutDe, b, T, ErroCobranca, texto, digitos, n, sn, cortar, semAcento, agoraTexto, hoje, somarDias, data, semTabela, semColuna };
