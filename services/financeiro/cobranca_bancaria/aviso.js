const { n } = require('./comum');

/*
 * Avisos no sino para quem configurou o convênio (último a gravar) — rejeição do banco, pagamento de título já baixado,
 * boleto baixado pelo banco com o título em aberto, certificado perto de vencer. Falha ao avisar nunca interrompe a rotina.
 */
async function avisar(convenio, { titulo, mensagem, link = 'financial/receipts', tipo = 'AVISO', registroId = null }) {
	const usuario = n(convenio && convenio.atualizado_por);
	if (!usuario) return false;
	try {
		await require('../../../utils/notificacao').criar(usuario, {
			tipo, titulo: String(titulo).slice(0, 150), mensagem: String(mensagem).slice(0, 1000), link,
			registroTabela: registroId ? 'ct_receb' : undefined, registroId: registroId || undefined,
		});
		return true;
	} catch (e) {
		console.error('[Cobrança registrada] Falha ao avisar no sino:', e.message);
		return false;
	}
}

module.exports = { avisar };
