const EmpresaService = require('../../services/parametro/empresa');
const permissao = require('../../utils/permissao_supervisor');
const auditoria = require('../../utils/auditoria');
const { inteiro } = require('../../utils/listagem_sql');
const servico = require('../../services/parametro/empresas_grupos');

/*
 * Parâmetros e Configurações > Grupos de produtos por empresa:
 *   GET /empresas_grupos/opcoes    { filial_inicial }: a empresa que a tela já traz escolhida (0 = nenhuma)
 *   GET /empresas_grupos/:filial   grupos da empresa (também lido pelo Relatório de Estoque e Entrega Futura)
 *   PUT /empresas_grupos/:filial   { grupos: [códigos] } troca a lista (076.01 - Parâmetros do sistema)
 * Só as empresas liberadas ao usuário. Toda gravação entra no Log de usuário.
 */

const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você.';
const paraLog = (grupos) => ({ grupos: grupos.map((g) => `${g.codigo} - ${g.nome}`).join('; ') });

/** Código da empresa da rota, só se ela existe e está liberada ao usuário (senão responde 404 e devolve null). */
async function lerFilial(req, res) {
	const filial = inteiro(req.params.filial);
	if (filial && (await EmpresaService.liberada(req, filial)) && (await servico.empresaExiste(filial))) return filial;
	res.status(404).json({ message: NAO_LIBERADA });
	return null;
}

/** GET /empresas_grupos/opcoes */
module.exports.opcoes = async function (req, res) {
	try {
		const inicial = await servico.empresaInicial();
		res.json({ filial_inicial: inicial && (await EmpresaService.liberada(req, inicial)) ? inicial : 0 });
	} catch (erro) {
		console.error('Grupos de produtos por empresa (opções):', erro);
		res.status(500).json({ message: 'Não foi possível carregar as opções da tela agora.' });
	}
};

/** GET /empresas_grupos/:filial */
module.exports.read = async function (req, res) {
	try {
		const filial = await lerFilial(req, res);
		if (!filial) return;
		res.json({ filial, grupos: await servico.daEmpresa(filial) });
	} catch (erro) {
		console.error('Grupos de produtos por empresa:', erro);
		res.status(500).json({ message: 'Não foi possível carregar os grupos da empresa agora.' });
	}
};

/** PUT /empresas_grupos/:filial */
module.exports.update = async function (req, res) {
	try {
		if (!(await permissao.exigir(req, res, permissao.PARAMETROS_SISTEMA))) return;
		const filial = await lerFilial(req, res);
		if (!filial) return;
		const { antes, depois } = await servico.gravar(filial, (req.body || {}).grupos);
		await auditoria.registrar(req, {
			tabela: 'empresas_grupos', entidade: 'Grupos de produtos da empresa', registroId: filial, acao: 'A',
			antes: paraLog(antes), depois: paraLog(depois), rotulos: { grupos: 'Grupos' },
		});
		res.json({ filial, grupos: depois, message: 'Grupos da empresa gravados.' });
	} catch (erro) {
		if (erro instanceof servico.ErroGrupos) return res.status(422).json({ message: erro.message, erros: erro.problemas });
		console.error('Gravar os grupos de produtos da empresa:', erro);
		res.status(500).json({ message: 'Não foi possível gravar os grupos da empresa agora.' });
	}
};
