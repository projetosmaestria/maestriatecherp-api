const auditoria = require('../../utils/auditoria');
const { criarTela } = require('./rota_tela');
const servico = require('../../services/vendas/importacao_produtos');

/*
 * Venda e Faturamento > Utilitários > Importação de Produtos (TFrmImportarProdutos do desktop): só a parte HTTP.
 *
 *   GET  /importacao_produtos/opcoes    colunas da planilha, tipos de produto e o que o usuário pode criar
 *   POST /importacao_produtos/previa    { linhas, numeros } → prévia (novos, já cadastrados, erros e o que será criado)
 *   POST /importacao_produtos           { linhas, numeros } → importa os produtos novos
 * Permissões: 009.02 (Produtos > Novo) para a tela; 011.02, 012.02 e 010.02 quando a planilha cria grupo, subgrupo ou
 * marca. O desktop não pedia permissão nenhuma.
 */

const { PERMISSOES, NOMES_PERMISSOES, COLUNAS, TIPOS, LIMITE_LINHAS } = servico.tabelas;
const tela = criarTela({
	nome: 'Importação de Produtos',
	caminho: 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; 009 - Produtos - Cadastro',
	permissoes: PERMISSOES,
	nomes: { '009.02': 'Novo' },
	usuarioDaTela: async (codigo, pode) => ({ codigo: Number(codigo) || 0, pode }),
	acessar: 'importar produtos',
});

const podeDe = (u) => ({ grupo: Boolean(u.pode.grupo), subgrupo: Boolean(u.pode.subgrupo), marca: Boolean(u.pode.marca) });

module.exports.opcoes = tela.rota('carregar a importação', {}, async (req, res, usuario) => {
	res.json({ colunas: COLUNAS, tipos: TIPOS, limite: LIMITE_LINHAS, permissoes: NOMES_PERMISSOES, pode: podeDe(usuario) });
});

module.exports.previa = tela.rota('conferir a planilha', {}, async (req, res, usuario) => {
	const r = await servico.gravacao.previa(req.body || {});
	res.json({ ...r, pode: podeDe(usuario) });
});

module.exports.importar = tela.rota('importar os produtos', {}, async (req, res, usuario) => {
	const r = await servico.gravacao.importar(req.body || {}, podeDe(usuario));
	const codigos = r.produtos.map((p) => p.codigo);
	const faixa = codigos.length > 1 ? `${codigos[0]} a ${codigos[codigos.length - 1]}` : String(codigos[0]);
	await auditoria.logDesktop(req, '1', `IMPORTAÇÃO DE PRODUTOS - ${codigos.length} produto(s), códigos ${faixa}`);
	for (const p of r.produtos.slice(0, 200)) {
		await auditoria.registrar(req, {
			tabela: 'cad_prod', entidade: 'Produto', registroId: p.codigo, acao: 'I', antes: {}, depois: { descricao: p.descricao, origem: `Planilha, linha ${p.linha}` },
			rotulos: { descricao: 'Descrição', origem: 'Origem' }, descricao: `Produto ${p.codigo} incluído pela importação de produtos`,
		});
	}
	return res.status(201).json({ ...r, message: `${codigos.length} produto(s) importado(s).` });
});
