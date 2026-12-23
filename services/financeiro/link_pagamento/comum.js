const b = require('../baixa/banco');

/*
 * Peças comuns do link de pagamento (Financeiro > Recebimentos > Links de pagamento; desktop u_consultaLinkPagamento.pas).
 * Tabelas do desktop: financeiro.ct_receb_linkpagamento (o link), ct_receb_linkpagamento_titulo (títulos de origem do link
 * com agrupamento) e ct_receb_linkpagamento_parcela (títulos novos do agrupamento/desmembramento).
 *   STATUS   WAITING aguardando · SUCCESS pago · CANCELED cancelado/expirado
 *   ORIGEM   RECEBER (título existente) · ORCAMENTO (orçamento/pedido, o título nasce na efetivação)
 *   APP      SICREDI = PIX Sicredi (PIX_ID = cobrança em conta_receber_pix); outro = gateway XKEY Pagamentos (Increazy)
 */

class ErroLink extends Error {
	constructor(status, mensagem, detalhes) {
		super(mensagem);
		this.status = status;
		this.detalhes = detalhes;
	}
}

const SITUACOES = { WAITING: 'Aguardando', SUCCESS: 'Pago', CANCELED: 'Cancelado' };
const METODOS = { PIX: 'PIX', CREDITO: 'Cartão de crédito', DEBITO: 'Cartão de débito', BOLETO: 'Boleto', NENHUM: '' };
const STATUS_ABERTOS = ['PENDENTE', 'ERRO'];
// Liquidação automática do serviço do desktop: só links dos últimos dias (uLiquidacaoLinkPagamento.JANELA_DIAS)
const JANELA_SERVICO_DIAS = 5;

const T = {
	link: () => `${b.FIN()}.ct_receb_linkpagamento`,
	titulo: () => `${b.FIN()}.ct_receb_linkpagamento_titulo`,
	parcela: () => `${b.FIN()}.ct_receb_linkpagamento_parcela`,
	pix: () => `${b.FIN()}.conta_receber_pix`,
};

const texto = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).trim();
const n = (v) => Number(v) || 0;
const ehPix = (link) => String(link.app || link.APP || '').toUpperCase() === 'SICREDI' || n(link.pix_id ?? link.PIX_ID) > 0;

/** Texto que representa o link: o Pix Copia e Cola no PIX Sicredi, senão a URL do gateway (getTextoLink do desktop). */
function textoDoLink(link) {
	const copiaECola = texto(link.texto_qrcode);
	return ehPix(link) && copiaECola ? copiaECola : texto(link.url);
}

/** Link com o que a efetivação e a tela precisam. `travar` usa FOR UPDATE (na transação). */
async function lerLink(t, id, { travar = false } = {}) {
	const [l] = await b.consultar(`
		SELECT L.ID AS id, TRIM(L.SLUG) AS slug, TRIM(L.APP) AS app, L.STATUS AS status, L.ORIGEM AS origem, L.AGRUPAMENTO AS agrupamento,
		       IFNULL(L.STATUS_AGRUPAMENTO, 'NENHUM') AS status_agrupamento, L.CT_RECEB_ID AS ct_receb_id, IFNULL(L.ORCAMENTO_ID, 0) AS orcamento_id,
		       TRIM(L.NOME_LINK) AS nome_link, TRIM(L.URL) AS url, L.TEXTO_QRCODE AS texto_qrcode, DATE_FORMAT(L.CREATED_AT, '%Y-%m-%d %H:%i:%s') AS criado_em,
		       L.METODO AS metodo, TRIM(L.METODO_TP_RECE) AS metodo_tp_rece, IFNULL(L.PARCELAS, 0) AS parcelas, IFNULL(L.INSTALLMENTS, 0) AS parcelas_pagas,
		       TRIM(IFNULL(L.NSU, '')) AS nsu, TRIM(IFNULL(L.BANDEIRA, '')) AS bandeira, L.VALOR_LINK AS valor_link, IFNULL(L.VALOR_JUROS, 0) AS valor_juros,
		       IFNULL(L.VALOR_DESCONTO, 0) AS valor_desconto, L.VALOR_COBRADO AS valor_cobrado, IFNULL(L.AGRUP_DESTINO, 0) AS agrup_destino,
		       DATE_FORMAT(L.DATA_EFETIVACAO, '%Y-%m-%d %H:%i:%s') AS data_efetivacao, TRIM(IFNULL(L.MENSAGEM_ERRO, '')) AS mensagem_erro,
		       IFNULL(L.USUARIO_ID, 0) AS usuario_id, IFNULL(L.CARTAO_CONTA_ID, 0) AS cartao_conta_id, IFNULL(L.CARTAO_ITEM, 0) AS cartao_item,
		       IFNULL(L.PIX_ID, 0) AS pix_id, COALESCE(R.FILIAL, O.FILIAL, 0) AS empresa_id
		  FROM ${T.link()} L
		  LEFT JOIN ${b.FIN()}.ct_receb R ON R.CODIGO = L.CT_RECEB_ID AND L.ORIGEM = 'RECEBER'
		  LEFT JOIN ${b.PRI()}.cad_orca O ON O.CODIGO = L.ORCAMENTO_ID AND L.ORIGEM = 'ORCAMENTO'
		 WHERE L.ID = :id ${travar ? 'FOR UPDATE' : ''}`, { id: n(id) }, t);
	if (!l) return null;
	return {
		...l, slug: texto(l.slug), app: texto(l.app), nome_link: texto(l.nome_link), url: texto(l.url), texto_qrcode: texto(l.texto_qrcode),
		status: String(l.status || '').toUpperCase(), metodo: String(l.metodo || 'NENHUM').toUpperCase(), mensagem_erro: texto(l.mensagem_erro),
		valor_link: l.valor_link === null ? null : b.r2(l.valor_link), valor_cobrado: l.valor_cobrado === null ? null : b.r2(l.valor_cobrado),
		valor_juros: b.r2(l.valor_juros), valor_desconto: b.r2(l.valor_desconto), agrupamento: l.agrupamento === 'S',
		pix: ehPix(l),
	};
}

const colunasLidas = new Map();
/**
 * Se a coluna existe na base da empresa (base que ainda não rodou o script do desktop fica sem as colunas novas).
 * A resposta "existe" vale até reiniciar; a "não existe" é conferida de novo a cada 10 minutos.
 */
async function temColuna(tabela, coluna) {
	const banco = String(b.FIN()).replace(/`/g, ''); // FIN() vem com crases, para o SQL
	const chave = `${banco}.${tabela}.${coluna}`.toUpperCase();
	const guardada = colunasLidas.get(chave);
	if (guardada && (guardada.existe || guardada.ate > Date.now())) return guardada.existe;
	const [l] = await b.consultar(`SELECT COUNT(*) AS q FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = :tabela AND COLUMN_NAME = :coluna`,
		{ banco, tabela, coluna }).catch(() => []);
	const existe = n(l && l.q) > 0;
	colunasLidas.set(chave, { existe, ate: Date.now() + 600000 });
	return existe;
}

/**
 * Linhas da tabela `log` do desktop com as mesmas mensagens que o SAX desktop grava: ação 5 (rotinas do link e falhas) ou
 * 1 (link gerado). Nunca interrompe a operação (a auditoria só registra o erro no console).
 */
async function logDesktop(req, mensagens, acao = '5') {
	const auditoria = require('../../../utils/auditoria');
	for (const m of (Array.isArray(mensagens) ? mensagens : [mensagens]).filter(Boolean)) {
		await auditoria.logDesktop(req || {}, acao, String(m).slice(0, 1000));
	}
}

module.exports = { ErroLink, SITUACOES, METODOS, STATUS_ABERTOS, JANELA_SERVICO_DIAS, T, texto, n, ehPix, textoDoLink, lerLink, logDesktop, temColuna, _colunas: colunasLidas };
