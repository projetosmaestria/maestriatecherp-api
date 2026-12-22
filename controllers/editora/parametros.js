const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const servico = require('../../services/editora/parametros');
const { erro } = require('../../services/editora/comum');
const { criarRota, permissao, codigoDe } = require('./rota');

/*
 * Editora > Parâmetros gerais. Permissão 460.01, a mesma do desktop (o item 460 é dividido com a Imobiliária):
 *   GET /editora/parametros                empresas liberadas, status e os campos da tela
 *   GET /editora/parametros/:empresa       parâmetros da empresa (existe = false quando ainda não tem)
 *   PUT /editora/parametros/:empresa       { inicial, inadimplente, recebimento, ultima_edicao } (0 = nenhum)
 */

const PERMISSAO = permissao('460.01', 'Acessar', 'consultar e alterar os parâmetros gerais da Editora', 'Aba Editora &gt; Parâmetros Gerais &gt; 460 - Parâmetros gerais');
const rota = criarRota('Parâmetros gerais');

async function empresaDaRota(req) {
	const empresa = codigoDe(req.params.empresa);
	const [e] = await servico.empresas(`AND e.FILIAL = ${empresa}${await filiais.condicao(req, 'e.FILIAL')}`);
	if (!e) throw erro(404, 'Empresa não encontrada ou não liberada para você.');
	return e;
}

module.exports.opcoes = rota(PERMISSAO, 'abrir os parâmetros', async (req, res) => {
	const [empresas, status] = await Promise.all([servico.empresas(await filiais.condicao(req, 'e.FILIAL')), servico.status()]);
	res.json({ empresas, status, campos: servico.CAMPOS.map(({ chave, rotulo, ajuda }) => ({ chave, rotulo, ajuda })) });
});

module.exports.read = rota(PERMISSAO, 'carregar os parâmetros da empresa', async (req, res) => {
	const empresa = await empresaDaRota(req);
	res.json(await servico.ler(Number(empresa.codigo)));
});

module.exports.update = rota(PERMISSAO, 'gravar os parâmetros', async (req, res) => {
	const empresa = await empresaDaRota(req);
	const { antes, depois } = await servico.gravar(Number(empresa.codigo), req.body || {});
	await auditoria.registrar(req, {
		tabela: 'editora_parametros', entidade: 'Parâmetros gerais da Editora', registroId: Number(empresa.codigo), acao: antes ? 'A' : 'I',
		antes: await servico.paraLog(antes), depois: await servico.paraLog(depois), rotulos: servico.ROTULOS, descricao: `Empresa ${empresa.codigo} - ${empresa.nome}`,
	});
	res.json({ ...depois, message: 'Parâmetros gravados.' });
});
