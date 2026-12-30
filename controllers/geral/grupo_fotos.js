const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const fotosCadastro = require('../../services/geral/fotos_cadastro');

/*
 * Fotos do grupo de produtos (aba Fotos do cadastro de grupos do SAX desktop, _Shared/CadProdGrupos.pas, exibidas por
 * _Shared/FotosGrupo.pas), na mesma tabela publico.fotos_grupo (GRUPO, SEQ único por grupo, DESCRICAO, FOTO) e com as
 * mesmas regras das fotos de clientes e marcas (services/geral/fotos_cadastro.js). Cada ação grava na hora.
 *
 *   GET    /grupo/:id/fotos          011.01  relação (sem o conteúdo) + onde as fotos ficam
 *   GET    /grupo/:id/fotos/:foto    011.01  imagem (?largura= miniatura JPEG)
 *   POST   /grupo/:id/fotos          011.03  multipart "foto" (JPG, PNG ou WEBP até 5 MB) + "descricao"
 *   PUT    /grupo/:id/fotos/:foto    011.03  { descricao }
 *   DELETE /grupo/:id/fotos/:foto    011.03  remove e renumera
 *
 * Auditoria no próprio grupo (cad_pgru), para aparecer no "Histórico de alterações" da tela. Na exclusão do grupo as
 * fotos saem junto (controllers/geral/grupo.js, removerDoGrupo: fotos_grupo não tem cascata).
 */

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 011 - Grupos';
const PERM = {
	consultar: { codigo: '011.01', nome: 'Consultar', acao: 'consultar as fotos dos grupos de produtos' },
	alterar: { codigo: '011.03', nome: 'Alterar', acao: 'incluir, alterar ou remover fotos dos grupos de produtos' },
};

const fotos = fotosCadastro.criar({ tabela: 'fotos_grupo', coluna: 'GRUPO', prefixo: 'grupo', noRegistro: 'no grupo', log: 'grupo_fotos' });

function semPermissao(res, p) {
	return res.status(403).json({
		message: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${p.nome} (${p.codigo})</small>`,
	});
}

/** Confere a permissão e o grupo da rota; devolve { codigo, nome } ou null (resposta de erro já enviada). */
async function grupoDaRota(req, res, permissao) {
	if (!(await helper.verificarPermissao(permissao.codigo, req.userId))) { semPermissao(res, permissao); return null; }
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	const [g] = codigo ? await publico.query('SELECT CODIGO codigo, TRIM(NOME) nome FROM cad_pgru WHERE CODIGO = :codigo', { replacements: { codigo }, type: QueryTypes.SELECT }) : [];
	if (!g) { res.status(404).json({ message: 'Grupo não encontrado.' }); return null; }
	return g;
}

/** Auditoria no grupo (o registroId é o código como a tela o usa, igual ao do cadastro). */
const auditar = (req, grupo) => (antes, depois, rotulos) => auditoria.registrar(req, {
	tabela: 'cad_pgru', entidade: 'Grupo de produtos', registroId: helper.verificarCodificarPk(grupo.codigo), acao: 'A', antes, depois, rotulos, descricao: grupo.nome,
}).catch((e) => console.error('[grupo_fotos] auditoria:', e.message));

const rota = (permissao, onde, executar) => async function (req, res) {
	try {
		const grupo = await grupoDaRota(req, res, permissao);
		if (grupo) await executar(req, res, grupo);
	} catch (e) {
		console.error(`[grupo_fotos] ${onde}:`, e);
		if (!res.headersSent) res.status(500).json({ message: `Erro ao ${onde}. Nada foi gravado.` });
	}
};

module.exports.fotos = rota(PERM.consultar, 'listar as fotos', (req, res, g) => fotos.lista(res, g.codigo));
module.exports.foto = rota(PERM.consultar, 'abrir a foto', (req, res, g) => fotos.imagem(req, res, g.codigo));
module.exports.fotoIncluir = rota(PERM.alterar, 'incluir a foto', (req, res, g) => fotos.incluir(req, res, g.codigo, auditar(req, g)));
module.exports.fotoAlterar = rota(PERM.alterar, 'alterar a foto', (req, res, g) => fotos.alterar(req, res, g.codigo, auditar(req, g)));
module.exports.fotoRemover = rota(PERM.alterar, 'remover a foto', (req, res, g) => fotos.remover(req, res, g.codigo, auditar(req, g)));

/** Exclusão do grupo: apaga as fotos na transação; devolve a limpeza da pasta para depois do commit. */
module.exports.removerDoGrupo = (codigo, transaction) => fotos.removerDoRegistro(codigo, transaction);
