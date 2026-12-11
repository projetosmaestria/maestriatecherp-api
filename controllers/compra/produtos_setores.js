const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const servico = require('../../services/estoque/produtos_setores');
const planilha = require('./planilha_estoque');
const filtrosPlanilha = require('./planilha_estoque_filtros');

/*
 * Compras > Estoque > Relatórios > Produtos nos setores (desktop VENDAS/RelProdutoSetor.pas, permissão 051.02).
 * Decisões em api/docs/estoque/produtos_setores.md; a consulta em services/estoque/produtos_setores.js.
 *
 *   GET /produtos_setores          lista agrupável por setor: filial, setores (1,2), produto, marca, grupo, subgrupo (g:s),
 *                                  fornecedor (último fornecedor), estoque (todas | negativo | positivo | zerado),
 *                                  cadastro (ativos | inativos | todos; padrão ativos, como o desktop), lotes=S, texto,
 *                                  tabela (preço de venda, com custos), offset, limit (-1 = todos, para exportar)
 *   GET /produtos_setores/opcoes   empresas, setores liberados, tabelas de preço, grupos, subgrupos, marcas (rótulo
 *                                  "Editora/Marca" em livraria), situações, casas decimais e permissões
 *
 * Só leitura. Setores: só os das empresas liberadas ao usuário e, para quem não é supervisor e tem vínculos, os de
 * setores_vendedor (o desktop avisava "não tem permissão para acessar este setor"). Custos e preços só com 009.11.
 */

const PRINCIPAL = bancoEmpresa.banco('principal');
const consultar = (sql, replacements = {}) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const numero = (v) => Number(v) || 0;
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? parseInt(v, 10) : 0);
const lista = (v) => [...new Set(String(v ?? '').split(',').map((x) => parseInt(x, 10)).filter((x) => x > 0))];
const LIMITE_PAGINA = 500;

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento';
const PERMISSAO = {
	relatorio: { codigo: '051.02', nome: 'Relatórios', item: 'Estoque &gt; 051 - Produtos nos setores' },
	custos: { codigo: '009.11', nome: 'Visualizar custos', item: 'Cadastros &gt; Produtos &gt; 009 - Cadastro' },
};
const pode = (req, chave) => helper.verificarPermissao(PERMISSAO[chave].codigo, req.userId);

async function exigir(req, res) {
	if (await pode(req, 'relatorio')) return true;
	const p = PERMISSAO.relatorio;
	res.status(403).json({
		message: `Você não tem permissão para emitir o relatório de produtos nos setores.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${p.item} &gt; Marcar ${p.nome} (${p.codigo})</small>`,
		permissao: p.codigo,
	});
	return false;
}

const PADROES = { estoque: 'todas', cadastro: 'ativos' };

/** Filtros da tela, validados (valores desconhecidos voltam ao padrão). */
function lerFiltros(q = {}) {
	return {
		filial: inteiro(q.filial),
		setores: lista(q.setores),
		produto: inteiro(q.produto),
		marca: lista(q.marca),
		grupo: lista(q.grupo),
		subgrupo: [...new Set(String(q.subgrupo ?? '').split(',').map((s) => s.trim()).filter((s) => /^\d+:\d+$/.test(s)))],
		fornecedor: lista(q.fornecedor),
		estoque: servico.SITUACOES_ESTOQUE[q.estoque] ? q.estoque : PADROES.estoque,
		cadastro: servico.SITUACOES_CADASTRO[q.cadastro] ? q.cadastro : PADROES.cadastro,
		lotes: String(q.lotes ?? '').toUpperCase() === 'S',
		texto: String(q.texto ?? '').trim().slice(0, 100),
		tabela: inteiro(q.tabela),
	};
}

/** Paginação: limit -1 (ou 0) devolve tudo; senão no máximo 500 por página. */
function lerPaginacao(q = {}) {
	const pedido = q.limit === undefined ? 50 : parseInt(q.limit, 10);
	const limit = Number.isFinite(pedido) && pedido > 0 ? Math.min(pedido, LIMITE_PAGINA) : -1;
	return { limit, offset: limit > 0 ? Math.max(parseInt(q.offset, 10) || 0, 0) : 0 };
}

/** Setores do filtro que o usuário pode ver (sem escolha: todos os liberados da empresa). */
async function setoresDoFiltro(req, f) {
	const liberados = await planilha.setoresLiberados(req, f.filial);
	if (!f.setores.length) return liberados;
	const escolhidos = new Set(f.setores);
	return liberados.filter((s) => escolhidos.has(s.codigo));
}

/** Tabela de preço: a escolhida, se o usuário pode vê-la; senão a padrão dele (getTabPadrao do desktop). */
async function tabelaEfetiva(req, pedida) {
	const t = await planilha.tabelasDoUsuario(req);
	return t.tabelas.some((x) => x.codigo === pedida) ? pedida : t.padrao;
}

/** GET /produtos_setores */
async function index(req, res) {
	try {
		if (!(await exigir(req, res))) return;
		const f = lerFiltros(req.query);
		const { limit, offset } = lerPaginacao(req.query);
		const [setores, custos] = await Promise.all([setoresDoFiltro(req, f), pode(req, 'custos')]);
		if (f.setores.length && setores.length < f.setores.length) {
			return res.status(403).json({ message: 'Você não tem permissão para acessar um ou mais setores escolhidos.' });
		}
		const vazio = { total: 0, data: [], subtotais: [], totais: servico.somar([], custos), contexto: { ver_custos: custos, tabela: 0, setores: [] } };
		if (!setores.length) return res.json(vazio);
		if (custos) f.tabela = await tabelaEfetiva(req, f.tabela);
		const codigos = setores.map((s) => s.codigo);
		const [linhas, soma] = await Promise.all([
			servico.listar(f, codigos, { offset, limit, custos }),
			servico.subtotais(f, codigos, { custos }),
		]);
		const data = f.lotes ? await servico.anexarLotes(linhas, f.estoque) : linhas;
		const empresaDe = new Map(setores.map((s) => [s.codigo, s.empresa]));
		res.json({
			total: soma.geral.registros,
			data,
			subtotais: soma.porSetor.map((s) => ({ ...s, empresa: empresaDe.get(s.setor) || '' })),
			totais: soma.geral,
			contexto: {
				ver_custos: custos, tabela: custos ? f.tabela : 0, lotes: f.lotes, estoque: f.estoque, cadastro: f.cadastro,
				setores: setores.map(({ codigo, nome, empresa }) => ({ codigo, nome, empresa })),
			},
		});
	} catch (erro) {
		console.error('Erro ao montar o relatório de produtos nos setores:', erro);
		res.status(500).json({ message: 'Não foi possível montar o relatório de produtos nos setores agora. Tente novamente.' });
	}
}

/** GET /produtos_setores/opcoes */
async function opcoes(req, res) {
	try {
		if (!(await exigir(req, res))) return;
		const filial = inteiro(req.query.filial);
		const condFilial = await filiais.condicao(req, 'FILIAL');
		const [setores, tabelas, casas, custos, listas, rotulos, empresas] = await Promise.all([
			planilha.setoresLiberados(req, 0), planilha.tabelasDoUsuario(req), planilha.casasDecimais(filial), pode(req, 'custos'),
			filtrosPlanilha.listas(), filtrosPlanilha.rotulos(),
			consultar(`SELECT FILIAL codigo, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ, RAZAO_SOCIAL) nome FROM ${PRINCIPAL}.empresas
				WHERE COALESCE(ATIVO, 'S') <> 'N'${condFilial} ORDER BY FILIAL`).catch(() => []),
		]);
		res.json({
			empresas: empresas.map((e) => ({ codigo: numero(e.codigo), nome: e.nome })),
			setores: setores.map(({ codigo, nome, filial: fil, empresa, ativo }) => ({ codigo, nome, filial: fil, empresa, ativo })),
			tabelas: custos ? tabelas.tabelas : [], tabela_padrao: custos ? tabelas.padrao : 0,
			situacoes_estoque: servico.SITUACOES_ESTOQUE, situacoes_cadastro: servico.SITUACOES_CADASTRO, padroes: PADROES,
			grupos: listas.grupo, subgrupos: listas.subgrupo, marcas: listas.marca, rotulos,
			casas, permissoes: { custos },
		});
	} catch (erro) {
		console.error('Erro ao carregar as opções do relatório de produtos nos setores:', erro);
		res.status(500).json({ message: 'Não foi possível carregar as opções da tela.' });
	}
}

module.exports = { index, opcoes, lerFiltros, lerPaginacao, PADROES };
