const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const sefaz = require('../../services/fiscal/sysnf/sefaz_situacao');
const { comuns } = require('./sysnf_nfse');

/*
 * Fiscal > Situação da SEFAZ (NF-e e NFC-e) de uma empresa, pelo SysNF. Só consulta. Permissão 033.20, como no SAX desktop, e só as
 * empresas liberadas para o usuário. Rota GET /sysnf/sefaz/situacao?filial= (routes/fiscal/sysnf.js).
 */
exports.situacao = async (req, res) => {
	try {
		if (!(await helper.verificarPermissao(comuns.PERMISSAO.codigo, req.userId))) return comuns.negar(res, 'consultar a situação da SEFAZ');
		const pedida = req.query.filial;
		if (pedida !== undefined && pedida !== '' && !/^\d{1,9}$/.test(String(pedida))) return res.status(422).json({ message: 'Empresa inválida.' });
		return res.json(await sefaz.situacao(pedida, { condicao: await filiais.condicao(req, 'FILIAL') }));
	} catch (e) { return comuns.responderErro(res, e, 'GET /sysnf/sefaz/situacao'); }
};
