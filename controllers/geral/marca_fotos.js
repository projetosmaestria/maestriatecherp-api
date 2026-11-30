const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const fotosCadastro = require('../../services/geral/fotos_cadastro');

/*
 * Fotos da marca de produto (aba Fotos do cadastro de marcas do SAX desktop, _Shared/CADPRODMARCAS.pas, exibidas
 * por _Shared/FotosMarca.pas), na mesma tabela publico.fotos_marca (MARCA, SEQ único por marca, DESCRICAO, FOTO)
 * e com as mesmas regras das fotos de clientes (services/geral/fotos_cadastro.js). Cada ação grava na hora.
 *
 *   GET    /marca/:id/fotos          010.01  relação (sem o conteúdo) + onde as fotos ficam
 *   GET    /marca/:id/fotos/:foto    010.01  imagem (?largura= miniatura JPEG)
 *   POST   /marca/:id/fotos          010.03  multipart "foto" (JPG, PNG ou WEBP até 5 MB) + "descricao"
 *   PUT    /marca/:id/fotos/:foto    010.03  { descricao }
 *   DELETE /marca/:id/fotos/:foto    010.03  remove e renumera
 *
 * Auditoria na própria marca (cad_pmar), para aparecer no "Histórico de alterações" da tela. Na exclusão da marca as
 * fotos saem junto (controllers/geral/marca.js, removerDaMarca: fotos_marca não tem cascata).
 */

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 010 - Editoras / Marcas';
const PERM = {
	consultar: { codigo: '010.01', nome: 'Consultar', acao: 'consultar as fotos das marcas de produtos' },
	alterar: { codigo: '010.03', nome: 'Alterar', acao: 'incluir, alterar ou remover fotos das marcas de produtos' },
};

const fotos = fotosCadastro.criar({ tabela: 'fotos_marca', coluna: 'MARCA', prefixo: 'marca', noRegistro: 'na marca', log: 'marca_fotos' });

function semPermissao(res, p) {
	return res.status(403).json({
		message: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${p.nome} (${p.codigo})</small>`,
	});
}

/** Confere a permissão e a marca da rota; devolve { codigo, descricao } ou null (resposta de erro já enviada). */
async function marcaDaRota(req, res, permissao) {
	if (!(await helper.verificarPermissao(permissao.codigo, req.userId))) { semPermissao(res, permissao); return null; }
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	const [m] = codigo ? await publico.query('SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM cad_pmar WHERE CODIGO = :codigo', { replacements: { codigo }, type: QueryTypes.SELECT }) : [];
	if (!m) { res.status(404).json({ message: 'Marca não encontrada.' }); return null; }
	return m;
}

/** Auditoria na marca (o registroId é o código como a tela o usa, igual ao do cadastro). */
const auditar = (req, marca) => (antes, depois, rotulos) => auditoria.registrar(req, {
	tabela: 'cad_pmar', entidade: 'Marca de produto', registroId: helper.verificarCodificarPk(marca.codigo), acao: 'A', antes, depois, rotulos, descricao: marca.descricao,
}).catch((e) => console.error('[marca_fotos] auditoria:', e.message));

const erro = (res, onde) => (e) => {
	console.error(`[marca_fotos] ${onde}:`, e);
	if (!res.headersSent) res.status(500).json({ message: `Erro ao ${onde}. Nada foi gravado.` });
};

module.exports.fotos = async function (req, res) {
	try {
		const marca = await marcaDaRota(req, res, PERM.consultar);
		if (marca) await fotos.lista(res, marca.codigo);
	} catch (e) { erro(res, 'listar as fotos')(e); }
};

module.exports.foto = async function (req, res) {
	try {
		const marca = await marcaDaRota(req, res, PERM.consultar);
		if (marca) await fotos.imagem(req, res, marca.codigo);
	} catch (e) { erro(res, 'abrir a foto')(e); }
};

module.exports.fotoIncluir = async function (req, res) {
	try {
		const marca = await marcaDaRota(req, res, PERM.alterar);
		if (marca) await fotos.incluir(req, res, marca.codigo, auditar(req, marca));
	} catch (e) { erro(res, 'incluir a foto')(e); }
};

module.exports.fotoAlterar = async function (req, res) {
	try {
		const marca = await marcaDaRota(req, res, PERM.alterar);
		if (marca) await fotos.alterar(req, res, marca.codigo, auditar(req, marca));
	} catch (e) { erro(res, 'alterar a foto')(e); }
};

module.exports.fotoRemover = async function (req, res) {
	try {
		const marca = await marcaDaRota(req, res, PERM.alterar);
		if (marca) await fotos.remover(req, res, marca.codigo, auditar(req, marca));
	} catch (e) { erro(res, 'remover a foto')(e); }
};

/** Exclusão da marca: apaga as fotos na transação; devolve a limpeza da pasta para depois do commit. */
module.exports.removerDaMarca = (codigo, transaction) => fotos.removerDoRegistro(codigo, transaction);
