const permissao = require('../../utils/permissao_configuracoes');
const auditoria = require('../../utils/auditoria');
const servico = require('../../services/parametro/indice_produtos');

/*
 * Parâmetros e Configurações > Índice dos produtos indexados (066.01, como no desktop):
 *   GET /indice_produtos   { indice, produtos_indexados }
 *   PUT /indice_produtos   { indice }
 */

/** GET /indice_produtos */
module.exports.read = async function (req, res) {
	try {
		if (!(await permissao.exigir(req, res, permissao.INDICE))) return;
		res.json(await servico.ler());
	} catch (erro) {
		console.error('Índice dos produtos indexados:', erro);
		res.status(500).json({ message: 'Não foi possível carregar o índice agora.' });
	}
};

/** PUT /indice_produtos */
module.exports.update = async function (req, res) {
	try {
		if (!(await permissao.exigir(req, res, permissao.INDICE))) return;
		const { antes, depois } = await servico.gravar((req.body || {}).indice);
		await auditoria.registrar(req, {
			tabela: 'parametros_indice', entidade: 'Índice dos produtos indexados', registroId: 1, acao: 'A',
			antes: { indice: antes }, depois: { indice: depois }, rotulos: { indice: 'Índice' },
		});
		res.json({ ...(await servico.ler()), message: 'Índice gravado.' });
	} catch (erro) {
		if (erro instanceof servico.ErroIndice) return res.status(422).json({ message: erro.message });
		console.error('Gravar o índice dos produtos indexados:', erro);
		res.status(500).json({ message: 'Não foi possível gravar o índice agora.' });
	}
};
