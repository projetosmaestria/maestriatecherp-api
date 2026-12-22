const EmpresaService = require('../../services/parametro/empresa');
const permissao = require('../../utils/permissao_supervisor');
const auditoria = require('../../utils/auditoria');
const { inteiro } = require('../../utils/listagem_sql');
const servico = require('../../services/parametro/empresa_xkey');

/*
 * Parâmetros e Configurações > Ativar ou atualizar empresa (cadastro da Xkey pelo CNPJ da empresa):
 *   GET /empresa_xkey/:filial   dados da empresa e da Xkey lado a lado (315.01 - Empresas > Consultar)
 *   PUT /empresa_xkey/:filial   { campos: ['cep', ...] } grava os campos escolhidos (315.03 - Empresas > Alterar)
 * Só empresa já cadastrada e liberada ao usuário; o CNPJ é o do cadastro, a tela não manda outro.
 */

const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você.';
const descricao = (e) => String(e.nome_fantasia || e.razao_social || '').trim();

function responderErro(res, erro, acao) {
	if (erro instanceof servico.ErroXkey) return res.status(erro.status).json({ message: erro.message });
	if (erro instanceof EmpresaService.ErroValidacao) return res.status(422).json({ message: erro.message, erros: erro.problemas });
	console.error(`Ativar ou atualizar empresa: erro ao ${acao}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${acao} agora.` });
}

async function lerEmpresa(req, res) {
	const filial = inteiro(req.params.filial);
	const empresa = filial && (await EmpresaService.liberada(req, filial)) ? await EmpresaService.cadastro(filial) : null;
	if (!empresa) res.status(404).json({ message: NAO_LIBERADA });
	return empresa;
}

/** GET /empresa_xkey/:filial */
module.exports.read = async function (req, res) {
	try {
		if (!(await permissao.exigir(req, res, permissao.CONSULTAR_EMPRESA))) return;
		const empresa = await lerEmpresa(req, res);
		if (!empresa) return;
		res.json({ filial: empresa.codigo, nome: descricao(empresa), cnpj: empresa.cnpj, campos: await servico.comparar(empresa) });
	} catch (erro) {
		responderErro(res, erro, 'consultar a empresa');
	}
};

/** PUT /empresa_xkey/:filial */
module.exports.update = async function (req, res) {
	try {
		if (!(await permissao.exigir(req, res, permissao.ALTERAR_EMPRESA))) return;
		const { campos } = req.body || {};
		if (!Array.isArray(campos) || !campos.length) return res.status(422).json({ message: 'Marque ao menos um campo para atualizar.' });
		const antes = await lerEmpresa(req, res);
		if (!antes) return;
		const mudancas = await servico.alteracoes(antes, campos);
		if (!Object.keys(mudancas).length) return res.status(422).json({ message: 'Os campos marcados já estão iguais aos do cadastro da MaestriaTech.' });
		await EmpresaService.atualizar(antes.codigo, mudancas, { supervisor: permissao.ehSupervisor(req) });
		const depois = await EmpresaService.cadastro(antes.codigo);
		const soMudancas = (e) => Object.fromEntries(Object.keys(mudancas).map((campo) => [campo, e[campo]]));
		await auditoria.registrar(req, {
			tabela: 'empresas', entidade: 'Empresa', registroId: antes.codigo, acao: 'A', descricao: descricao(depois),
			antes: soMudancas(antes), depois: soMudancas(depois), rotulos: EmpresaService.ROTULOS,
		});
		res.json({ alterados: Object.keys(mudancas).map((campo) => EmpresaService.ROTULOS[campo]), message: 'Empresa atualizada com os dados da MaestriaTech.' });
	} catch (erro) {
		responderErro(res, erro, 'atualizar a empresa');
	}
};
