const fs = require('fs');
const formidable = require('formidable');
const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const regras = require('../../services/compras/produto_anexos_regras');

/*
 * Anexos do produto (menu de contexto da consulta de produtos do SAX desktop > "Anexar documentos...", Produtos.pas,
 * que abre _Shared/forms_cadastro/u_cadastroAnexos.pas), gravados nas mesmas tabelas e do mesmo jeito para o desktop
 * continuar vendo: principal.anexos_produto (um registro por anexo) e anexos_produto_itens (conteúdo em partes de
 * 2 MB). Regras sem banco em services/compras/produto_anexos_regras.js. Cada ação grava na hora (não depende do
 * Salvar do cadastro).
 *
 *   GET    /produto/:id/anexos            009.01  relação (sem o conteúdo)
 *   GET    /produto/:id/anexos/:anexo     009.01  arquivo (?baixar=1 para download)
 *   POST   /produto/:id/anexos            009.03  multipart "arquivo" (PDF, imagens, Word ou Excel até 5 MB) + "descricao"
 *   PUT    /produto/:id/anexos/:anexo     009.03  { descricao }
 *   DELETE /produto/:id/anexos/:anexo     009.03
 *
 * Permissão: no desktop a conferência da 009.03 (Alterar) está comentada no clique; o SAX Web exige a 009.03 para
 * gravar e a 009.01 (Consultar) para ver e baixar. Auditoria no próprio produto (cad_prod), para aparecer no
 * "Histórico de alterações" do cadastro. A exclusão do produto apaga os anexos (produto_cadastro.js e a chave
 * estrangeira ON DELETE CASCADE das duas tabelas).
 */

const PRI = () => bancoEmpresa.banco('principal');
const consultar = (sql, replacements = {}, transaction) => publico.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements = {}, transaction) => publico.query(sql, { replacements, transaction });
const inserir = async (sql, replacements = {}, transaction) => Number((await publico.query(sql, { replacements, transaction, type: QueryTypes.INSERT }))[0]) || 0;

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 009 - Cadastro';
const PERM = {
	consultar: { codigo: '009.01', nome: 'Consultar - Acesso pelo Menu', acao: 'consultar os anexos de produtos' },
	gravar: { codigo: '009.03', nome: 'Alterar', acao: 'incluir, alterar ou remover anexos de produtos' },
};

function semPermissao(res, p) {
	return res.status(403).json({
		message: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${p.nome} (${p.codigo})</small>`,
	});
}

/** Confere a permissão e o produto da rota; { codigo, descricao } ou null (resposta de erro já enviada). */
async function produtoDaRota(req, res, permissao) {
	if (!(await helper.verificarPermissao(permissao.codigo, req.userId))) { semPermissao(res, permissao); return null; }
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	const [p] = codigo ? await consultar('SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM cad_prod WHERE CODIGO = :codigo', { codigo }) : [];
	if (!p) { res.status(404).json({ message: 'Produto não encontrado.' }); return null; }
	return p;
}

const registrar = (req, produto, antes, depois, rotulos) => auditoria.registrar(req, {
	tabela: 'cad_prod', entidade: 'Produto', registroId: produto.codigo, acao: 'A', antes, depois, rotulos, descricao: produto.descricao,
}).catch((e) => console.error('[produto_anexos] auditoria:', e.message));

/** Lê o multipart (um arquivo + campos) com o limite de tamanho; { campos, arquivo } ou lança { status, message }. */
function lerFormulario(req) {
	return new Promise((resolve, reject) => {
		const form = new formidable.IncomingForm({ maxFileSize: regras.TAMANHO_MAXIMO, maxFiles: 1 });
		form.parse(req, (erro, campos, arquivos) => {
			if (erro) return reject({ status: 422, message: 'O arquivo deve ter até 5 MB.' });
			const arquivo = arquivos && (arquivos.arquivo || Object.values(arquivos)[0]);
			resolve({ campos: campos || {}, arquivo: Array.isArray(arquivo) ? arquivo[0] : arquivo });
		});
	});
}
const campo = (campos, nome) => {
	const v = campos[nome];
	return String(Array.isArray(v) ? v[0] : (v ?? ''));
};
// Data de hoje no fuso do Brasil (o MySQL pode estar em UTC e o CURDATE() viraria o dia à noite)
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const dataIso = (v) => {
	if (!v) return null;
	const t = v instanceof Date ? v.toISOString() : String(v);
	return t.slice(0, 10) > '1900-01-01' ? t.slice(0, 10) : null;
};
// Base sem as tabelas do desktop (anexos_produto / anexos_produto_itens): avisa em vez de erro interno
const semTabela = (erro) => !!erro && [erro, erro.original, erro.parent].some((e) => e && (e.errno === 1146 || e.code === 'ER_NO_SUCH_TABLE'));
const SEM_TABELA = 'O banco desta empresa não tem as tabelas de anexos de produtos do MaestriaTech desktop (anexos_produto). Peça ao suporte para atualizar a estrutura do banco.';
const tratarErro = (res, onde) => (erro) => {
	if (erro && erro.status) return res.status(erro.status).json({ message: erro.message });
	if (semTabela(erro)) return res.status(422).json({ message: SEM_TABELA });
	console.error(`[produto_anexos] ${onde}:`, erro);
	res.status(500).json({ message: `Erro ao ${onde}. Nada foi gravado.` });
};

async function listar(produto) {
	const linhas = await consultar(`SELECT a.ID id, a.ITEM item, a.DESCRICAO descricao, a.TIPO_ARQUIVO tipo_arquivo, a.DATA_CADASTRO data_cadastro,
			a.DATA_ALTERACAO data_alteracao, COALESCE((SELECT SUM(LENGTH(i.CONTEUDO)) FROM ${PRI()}.anexos_produto_itens i WHERE i.ANEXO_ID = a.ID), 0) tamanho
		FROM ${PRI()}.anexos_produto a WHERE a.PRODUTO_ID = :produto ORDER BY a.ITEM, a.ID`, { produto });
	return linhas.map((a) => ({
		id: a.id,
		item: Number(a.item) || 0,
		descricao: a.descricao || '',
		tipo: regras.extensaoGravada(a.tipo_arquivo).replace(/^\./, ''),
		data_cadastro: dataIso(a.data_cadastro),
		data_alteracao: dataIso(a.data_alteracao),
		nome_arquivo: regras.nomeDownload(a),
		tamanho: Number(a.tamanho) || 0,
		disponivel: Number(a.tamanho) > 0,
	}));
}

async function anexoDaRota(req, produto) {
	const [a] = await consultar(`SELECT ID id, ITEM item, DESCRICAO descricao, TIPO_ARQUIVO tipo_arquivo FROM ${PRI()}.anexos_produto WHERE ID = :id AND PRODUTO_ID = :produto`,
		{ id: Number(req.params.anexo) || 0, produto: produto.codigo });
	return a || null;
}

const resposta = async (produto, extra = {}) => ({ ...extra, itens: await listar(produto.codigo), formatos: regras.FORMATOS_ANEXO, tamanho_maximo: regras.TAMANHO_MAXIMO });

module.exports.listar = async function (req, res) {
	try {
		const produto = await produtoDaRota(req, res, PERM.consultar);
		if (!produto) return;
		res.json(await resposta(produto));
	} catch (e) {
		if (semTabela(e)) return res.json({ itens: [], indisponivel: SEM_TABELA, formatos: regras.FORMATOS_ANEXO, tamanho_maximo: regras.TAMANHO_MAXIMO });
		tratarErro(res, 'listar os anexos')(e);
	}
};

module.exports.baixar = async function (req, res) {
	try {
		const produto = await produtoDaRota(req, res, PERM.consultar);
		if (!produto) return;
		const a = await anexoDaRota(req, produto);
		if (!a) return res.status(404).json({ message: 'Anexo não encontrado.' });
		const partes = await consultar(`SELECT CONTEUDO conteudo FROM ${PRI()}.anexos_produto_itens WHERE ANEXO_ID = :id ORDER BY ID`, { id: a.id });
		const conteudo = regras.juntar(partes.map((p) => p.conteudo));
		if (!conteudo.length) return res.status(404).json({ message: 'O anexo está sem conteúdo.' });
		const nome = regras.nomeDownload(a);
		res.setHeader('Content-Type', regras.mimeAnexo(a.tipo_arquivo, conteudo));
		res.setHeader('Content-Disposition', `${req.query.baixar ? 'attachment' : 'inline'}; filename="${nome.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(nome)}`);
		res.setHeader('Cache-Control', 'private, no-store');
		res.send(conteudo);
	} catch (e) { tratarErro(res, 'abrir o anexo')(e); }
};

module.exports.incluir = async function (req, res) {
	let temporario = null;
	try {
		const produto = await produtoDaRota(req, res, PERM.gravar);
		if (!produto) return;
		const { campos, arquivo } = await lerFormulario(req);
		temporario = arquivo;
		const { descricao, erro } = regras.validarDescricao(campo(campos, 'descricao'));
		const erros = erro ? [erro] : [];
		let conteudo = null;
		let tipo = null;
		if (!arquivo) erros.push('Arquivo: escolha o arquivo.');
		else {
			conteudo = fs.readFileSync(arquivo.filepath);
			tipo = conteudo.length ? regras.tipoAnexo(conteudo, arquivo.originalFilename) : null;
			if (!conteudo.length) erros.push('Arquivo: vazio.');
			else if (!tipo) erros.push(`Arquivo: envie ${regras.FORMATOS_ANEXO}.`);
		}
		if (erros.length) return res.status(422).json({ message: erros.join(' '), erros });

		const id = await publico.transaction(async (transaction) => {
			const [m] = await consultar(`SELECT MAX(ITEM) maior FROM ${PRI()}.anexos_produto WHERE PRODUTO_ID = :produto FOR UPDATE`, { produto: produto.codigo }, transaction);
			const novo = await inserir(`INSERT INTO ${PRI()}.anexos_produto (PRODUTO_ID, ITEM, DESCRICAO, TIPO_ARQUIVO, DATA_CADASTRO, DATA_ALTERACAO)
				VALUES (:produto, :item, :descricao, :tipo, :hoje, :hoje)`, { produto: produto.codigo, item: regras.proximoItem(m && m.maior), descricao, tipo: tipo.ext, hoje: hoje() }, transaction);
			for (const parte of regras.dividir(conteudo)) {
				await executar(`INSERT INTO ${PRI()}.anexos_produto_itens (ANEXO_ID, CONTEUDO) VALUES (:anexo, :conteudo)`, { anexo: novo, conteudo: parte }, transaction);
			}
			return novo;
		});
		await registrar(req, produto, { anexo_incluido: '' }, { anexo_incluido: `${descricao} (${tipo.ext.slice(1)})` }, { anexo_incluido: 'Anexo incluído' });
		res.status(201).json(await resposta(produto, { message: 'Anexo incluído.', id: id || null }));
	} catch (e) {
		tratarErro(res, 'incluir o anexo')(e);
	} finally {
		if (temporario && temporario.filepath) fs.unlink(temporario.filepath, () => {});
	}
};

module.exports.alterar = async function (req, res) {
	try {
		const produto = await produtoDaRota(req, res, PERM.gravar);
		if (!produto) return;
		const a = await anexoDaRota(req, produto);
		if (!a) return res.status(404).json({ message: 'Anexo não encontrado.' });
		const { descricao, erro } = regras.validarDescricao(req.body && req.body.descricao);
		if (erro) return res.status(422).json({ message: erro, erros: [erro] });
		if (descricao === (a.descricao || '')) return res.json(await resposta(produto, { message: 'Nada foi alterado.' }));
		await executar(`UPDATE ${PRI()}.anexos_produto SET DESCRICAO = :descricao, DATA_ALTERACAO = :hoje WHERE ID = :id`, { descricao, id: a.id, hoje: hoje() });
		await registrar(req, produto, { anexo_descricao: a.descricao || '' }, { anexo_descricao: descricao }, { anexo_descricao: 'Anexo: descrição' });
		res.json(await resposta(produto, { message: 'Descrição do anexo alterada.' }));
	} catch (e) { tratarErro(res, 'alterar o anexo')(e); }
};

module.exports.remover = async function (req, res) {
	try {
		const produto = await produtoDaRota(req, res, PERM.gravar);
		if (!produto) return;
		const a = await anexoDaRota(req, produto);
		if (!a) return res.status(404).json({ message: 'Anexo não encontrado.' });
		await publico.transaction(async (transaction) => {
			await executar(`DELETE FROM ${PRI()}.anexos_produto_itens WHERE ANEXO_ID = :id`, { id: a.id }, transaction);
			await executar(`DELETE FROM ${PRI()}.anexos_produto WHERE ID = :id AND PRODUTO_ID = :produto`, { id: a.id, produto: produto.codigo }, transaction);
		});
		const nome = `${a.descricao || 'Sem descrição'}${a.tipo_arquivo ? ` (${regras.extensaoGravada(a.tipo_arquivo).slice(1)})` : ''}`;
		await registrar(req, produto, { anexo_removido: nome }, { anexo_removido: '' }, { anexo_removido: 'Anexo removido' });
		res.json(await resposta(produto, { message: 'Anexo removido.' }));
	} catch (e) { tratarErro(res, 'remover o anexo')(e); }
};

/** Apaga os anexos do produto (exclusão do cadastro, na mesma transação). */
async function apagarDoProduto(codigo, transaction) {
	try {
		await executar(`DELETE FROM ${PRI()}.anexos_produto_itens WHERE ANEXO_ID IN (SELECT ID FROM ${PRI()}.anexos_produto WHERE PRODUTO_ID = :codigo)`, { codigo }, transaction);
		await executar(`DELETE FROM ${PRI()}.anexos_produto WHERE PRODUTO_ID = :codigo`, { codigo }, transaction);
	} catch (erro) {
		// Base sem as tabelas de anexos: não há o que apagar (o erro de tabela inexistente não desfaz a transação no MySQL)
		if (!semTabela(erro)) throw erro;
	}
}

module.exports.apagarDoProduto = apagarDoProduto;
module.exports.PERM = PERM;
