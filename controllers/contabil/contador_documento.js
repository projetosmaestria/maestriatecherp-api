const helper = require('../../utils/helper.util');
const documentos = require('../../services/contabil/contador_documento');
const recibo = require('../../services/contabil/sped_recibo');
const filtros = require('./contador_documento_filtros');

/*
 * Contábil e Escrita > Documentos com o contador: só a parte HTTP. As regras, a gravação e o log ficam em
 * services/contabil/contador_documento. Permissão 1077: .01 Consultar, .04 Enviar documentos (também altera), .05 Excluir
 * documentos. A .06 (Documentos de folha) é conferida no serviço, em cada documento dessa categoria.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Escrita Fiscal &gt; Sped Fiscal/Pis e Cofins &gt; Pendências e documentos (1077)';
const permissao = (codigo, funcao, acao) => ({ codigo, acao, caminho: `${CAMINHO} &gt; Marcar ${funcao} (${codigo})` });
const PERMISSAO = {
	consultar: permissao('1077.01', 'Consultar', 'consultar os documentos com o contador'),
	enviar: permissao('1077.04', 'Enviar documentos', 'enviar ou alterar documentos com o contador'),
	excluir: permissao('1077.05', 'Excluir documentos', 'excluir documentos com o contador'),
};

const rota = (contexto, exigida, executar) => async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(exigida.codigo, req.userId))) {
			return void res.status(403).json({ message: `Você não tem permissão para ${exigida.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${exigida.caminho}</small>`, permissao: exigida.codigo });
		}
		await executar(req, res);
	} catch (erro) {
		if (erro instanceof documentos.ErroDocumento) return void res.status(erro.status).json({ message: erro.message, ...(erro.detalhes || {}) });
		console.error(`Documentos do contador: erro ao ${contexto}:`, erro);
		res.status(500).json({ message: `Erro ao ${contexto}.` });
	}
};

const { consultar, enviar, excluir } = PERMISSAO;
module.exports.index = rota('listar os documentos', consultar, async (req, res) => res.json(await documentos.listar(req, req.query)));
module.exports.filtros = rota('carregar os filtros avançados', consultar, async (req, res) => res.json(await filtros.catalogo(req)));
module.exports.opcoes = rota('carregar as opções', consultar, async (req, res) => res.json(await documentos.opcoes(req)));
module.exports.show = rota('abrir o documento', consultar, async (req, res) => res.json(await documentos.ler(req, req.params.id)));
module.exports.arquivo = rota('baixar o arquivo', consultar, async (req, res) => recibo.enviar(res, await documentos.arquivo(req, req.params.id, req.params.arquivo)));
module.exports.store = rota('enviar o documento', enviar, async (req, res) => {
	res.status(201).json({ ...(await documentos.enviar(req, req.body || {})), message: 'Documento enviado.' });
});
module.exports.update = rota('alterar o documento', enviar, async (req, res) => {
	res.json({ ...(await documentos.alterar(req, req.params.id, req.body || {})), message: 'Documento alterado.' });
});
module.exports.destroy = rota('excluir os documentos', excluir, async (req, res) => {
	const { excluidos } = await documentos.excluir(req, (req.body || {}).codigos);
	res.json({ excluidos, message: excluidos === 1 ? 'Documento excluído.' : `${excluidos} documentos excluídos.` });
});
module.exports.PERMISSAO = PERMISSAO;
