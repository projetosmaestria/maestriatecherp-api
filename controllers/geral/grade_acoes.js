const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { nomeTipo } = require('../../utils/produto_tipos');

/*
 * Prévia e "Mais ações" da listagem de Cadastros > Produtos > Grades (menu de contexto da consulta de grades do SAX
 * desktop, _Shared/Grades.pas), com as permissões do desktop:
 *
 *   GET /grade/:id/resumo        300.01  prévia: identificação, variações com estoque, preços das tabelas de consulta
 *                                        (009.22) e composição (009.08)
 *   GET /grade/:id/subprodutos   009.08  subprodutos que compõem a grade (com_grade, CompGrades.pas) e os serviços
 *   GET /grade/:id/processos     009.08  processos que compõem a grade (producao.proces_grade, ComProcGrade.pas)
 *   GET /grade/composicoes       009.08  composição e serviços de várias grades (relatório em PDF da listagem)
 *
 * Estoque atual como a consulta do desktop: prod_setor.ESTOQUE dos setores com EST_ATUAL = 'X', só das empresas
 * liberadas para o usuário (utils/filiais_usuario.js).
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const consultar = (sql, replacements) => publico.query(sql, { replacements, type: QueryTypes.SELECT });
const n = (v) => Number(v) || 0;
const dataIso = (v) => {
	if (!v) return null;
	const t = v instanceof Date ? v.toISOString() : String(v);
	return t.slice(0, 10) > '1900-01-01' ? t.slice(0, 10) : null;
};
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

// Quantas variações e itens da composição a prévia mostra (a cloa tem grades com dezenas de variações)
const LIMITE_VARIACOES = 30;
const LIMITE_COMPOSICAO = 30;

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos';
const PERMISSOES = {
	consultar: { codigo: '300.01', acao: 'consultar grades', caminho: `${CAMINHO} &gt; Grades &gt; 300 - Cadastro &gt; Marcar Consultar (300.01)` },
	precos: { codigo: '009.22', acao: 'ver os preços das tabelas de consulta', caminho: `${CAMINHO} &gt; 009 - Cadastro &gt; Marcar Preços/promoções do produto (009.22)` },
	composicao: { codigo: '009.08', acao: 'consultar a composição (subprodutos e processos) das grades', caminho: `${CAMINHO} &gt; 009 - Cadastro &gt; Marcar Subprodutos que compõe este produto (009.08)` },
};
const aviso = (p) => `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${p.caminho}</small>`;
const pode = async (req, p) => helper.ehSupervisor(req.supervisor) || req.restrito || helper.verificarPermissao(p.codigo, req.userId);
async function exigir(req, res, p) {
	if (await pode(req, p)) return true;
	res.status(403).json({ message: aviso(p) });
	return false;
}

async function gradeDaRota(req, res) {
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	const [g] = await consultar('SELECT CODIGO codigo, TRIM(DESCRICAO) descricao, ATIVO ativo FROM grades WHERE CODIGO = :codigo', { codigo });
	if (!g) { res.status(404).json({ message: 'Grade não encontrada.' }); return null; }
	return g;
}

/** Composição da grade (com_grade) com a descrição e a unidade básica de cada subproduto. */
function composicao(grade, limite = 0) {
	return consultar(`
		SELECT cg.SEQ seq, cg.SUBPRODUTO produto, TRIM(p.DESCRICAO) descricao, p.ATIVO ativo, cg.QUANTIDADE quantidade, cg.PERDA perda,
		       (SELECT TRIM(u.SIGLA) FROM unid_prod u WHERE u.PRODUTO = p.CODIGO AND ROUND(u.FATOR_QTDE, 6) = 1 ORDER BY u.ITEM LIMIT 1) unidade
		  FROM com_grade cg LEFT JOIN cad_prod p ON p.CODIGO = cg.SUBPRODUTO
		 WHERE cg.GRADE = :grade ORDER BY cg.SEQ${limite ? ` LIMIT ${Number(limite)}` : ''}`, { grade });
}

const itemComposicao = (c) => ({ seq: n(c.seq), produto: c.produto, descricao: c.descricao || '', ativo: c.ativo || '', quantidade: n(c.quantidade), perda: n(c.perda), unidade: c.unidade || '' });

/** Serviços da composição da grade (com_serv_grade). */
function servicos(grade) {
	return consultar(`
		SELECT cs.SEQ seq, cs.SERVICO servico, TRIM(COALESCE(sv.APLICACAO, '')) descricao, cs.QUANTIDADE quantidade
		  FROM com_serv_grade cs LEFT JOIN cad_serv sv ON sv.CODIGO = cs.SERVICO
		 WHERE cs.GRADE = :grade ORDER BY cs.SEQ`, { grade });
}

/** GET /grade/:id/resumo — dados da prévia da listagem. */
async function resumo(req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.consultar))) return;
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const [g] = await consultar(`
			SELECT g.CODIGO codigo, TRIM(g.DESCRICAO) descricao, TRIM(g.DESCR_REDUZ) descr_reduz, TRIM(g.NUM_ORIGINAL) num_original, TRIM(g.OUTRO_COD) outro_cod,
			       g.ATIVO ativo, g.TIPO tipo, g.INDEXADO indexado, g.CONTR_LOTE_SERIE lote_serie, g.ESTOQUE_MIN estoque_min, g.ESTOQUE_MAX estoque_max, TRIM(g.ORIGEM) origem,
			       TRIM(gr.NOME) grupo, TRIM(sg.DESCRICAO) subgrupo, TRIM(m.DESCRICAO) marca, TRIM(ct.DESCRICAO) categoria, TRIM(cf.NCM) ncm,
			       IF(g.DATA_CADASTRO > '1900-01-01', DATE_FORMAT(g.DATA_CADASTRO, '%Y-%m-%d'), NULL) data_cadastro,
			       IF(g.DATA_LANCAMENTO > '1900-01-01', DATE_FORMAT(g.DATA_LANCAMENTO, '%Y-%m-%d'), NULL) data_lancamento,
			       (SELECT TRIM(u.SIGLA) FROM unid_grade u WHERE u.GRADE = g.CODIGO AND ROUND(u.FATOR_VAL, 6) = 1 AND ROUND(u.FATOR_QTDE, 6) = 1 ORDER BY u.ITEM LIMIT 1) unidade,
			       (SELECT GROUP_CONCAT(DISTINCT c.DESCRICAO ORDER BY c.ORDEM, c.DESCRICAO SEPARATOR ' x ') FROM itens_grade i JOIN carac_grade c ON c.CODIGO = i.CARAC WHERE i.GRADE = g.CODIGO) caracteristicas
			  FROM grades g
			  LEFT JOIN cad_pgru gr ON gr.CODIGO = g.GRUPO AND g.GRUPO > 0
			  LEFT JOIN subgrupos sg ON sg.COD_GRUPO = g.GRUPO AND sg.CODIGO = g.SUBGRUPO AND g.SUBGRUPO > 0
			  LEFT JOIN cad_pmar m ON m.CODIGO = g.MARCA AND g.MARCA > 0
			  LEFT JOIN cad_categ ct ON ct.CODIGO = g.CATEGORIA AND g.CATEGORIA > 0
			  LEFT JOIN class_fiscal cf ON cf.CODIGO = g.CLASS_FISCAL AND g.CLASS_FISCAL > 0
			 WHERE g.CODIGO = :codigo`, { codigo });
		if (!g) return res.status(404).json({ message: 'Grade não encontrada.' });

		const r = { grade: codigo };
		const filtroSetor = await filiais.condicao(req, 'st.FILIAL');
		const [variacoes, [totais], verPrecos, verComposicao, s] = await Promise.all([
			consultar(`
				SELECT p.CODIGO codigo, TRIM(p.DESCRICAO) descricao, p.ATIVO ativo,
				       (SELECT GROUP_CONCAT(TRIM(i.VALOR) ORDER BY c.ORDEM, c.DESCRICAO SEPARATOR ' · ') FROM itens_grade i LEFT JOIN carac_grade c ON c.CODIGO = i.CARAC
				         WHERE i.GRADE = p.GRADE AND i.PRODUTO = p.CODIGO) valores,
				       (SELECT COALESCE(SUM(ps.ESTOQUE), 0) FROM ${PRI()}.prod_setor ps JOIN ${PRI()}.setores st ON st.CODIGO = ps.SETOR AND st.EST_ATUAL = 'X'
				         WHERE ps.PRODUTO = p.CODIGO${filtroSetor}) estoque
				  FROM cad_prod p WHERE p.GRADE = :grade ORDER BY p.ATIVO = 'S' DESC, p.CODIGO LIMIT ${LIMITE_VARIACOES}`, r),
			consultar(`
				SELECT COUNT(*) variacoes, COALESCE(SUM(p.ATIVO = 'S'), 0) ativas,
				       (SELECT COALESCE(SUM(ps.ESTOQUE), 0) FROM cad_prod pv JOIN ${PRI()}.prod_setor ps ON ps.PRODUTO = pv.CODIGO
				          JOIN ${PRI()}.setores st ON st.CODIGO = ps.SETOR AND st.EST_ATUAL = 'X' WHERE pv.GRADE = :grade${filtroSetor}) estoque
				  FROM cad_prod p WHERE p.GRADE = :grade`, r),
			pode(req, PERMISSOES.precos),
			pode(req, PERMISSOES.composicao),
			require('../../utils/parametros_cliente').sistema().catch(() => ({})),
		]);

		// Preços das tabelas de consulta 1 e 2 (como a consulta do desktop: × índice financeiro na grade indexada)
		let precos;
		if (verPrecos) {
			const tabelas = await consultar(`
				SELECT tp.CODIGO tabela, TRIM(tp.DESCRICAO) nome, IF(tp.CONSULTA1 = 'S', 1, 2) consulta,
				       (SELECT t.PRECO FROM grade_tabprecos t WHERE t.GRADE = :grade AND t.TABELA = tp.CODIGO AND IFNULL(t.LIG_PROD_REFERENCIA, 0) = 0 ORDER BY IFNULL(t.UNID_GRADE, 0) <> 0, t.CODIGO LIMIT 1) preco,
				       (SELECT t.PROMOCAO FROM grade_tabprecos t WHERE t.GRADE = :grade AND t.TABELA = tp.CODIGO AND IFNULL(t.LIG_PROD_REFERENCIA, 0) = 0 ORDER BY IFNULL(t.UNID_GRADE, 0) <> 0, t.CODIGO LIMIT 1) promocao,
				       (SELECT t.VALID_PROM FROM grade_tabprecos t WHERE t.GRADE = :grade AND t.TABELA = tp.CODIGO AND IFNULL(t.LIG_PROD_REFERENCIA, 0) = 0 ORDER BY IFNULL(t.UNID_GRADE, 0) <> 0, t.CODIGO LIMIT 1) valid_prom
				  FROM tab_precos tp WHERE tp.CONSULTA1 = 'S' OR tp.CONSULTA2 = 'S' ORDER BY consulta, tp.CODIGO`, r);
			const [par] = g.indexado === 'S' ? await consultar(`SELECT INDICE indice FROM ${PRI()}.parametros LIMIT 1`).catch(() => [{}]) : [{}];
			const indice = g.indexado === 'S' && n(par && par.indice) > 0 ? n(par.indice) : 1;
			const vistas = new Set();
			precos = tabelas.filter((t) => !vistas.has(t.consulta) && vistas.add(t.consulta)).map((t) => {
				const validade = dataIso(t.valid_prom);
				const promocao = n(t.promocao) > 0 && (!validade || validade >= hoje());
				return {
					tabela: t.tabela, nome: t.nome, consulta: t.consulta, preco: t.preco === null ? null : n(t.preco) * indice,
					promocao: promocao ? n(t.promocao) * indice : null, validade_promocao: promocao ? validade : null,
				};
			});
		} else {
			precos = { bloqueado: true, mensagem: aviso(PERMISSOES.precos) };
		}

		let estrutura;
		if (verComposicao) {
			const [itens, [{ total }], [{ servicos: qtdServicos }]] = await Promise.all([
				composicao(codigo, LIMITE_COMPOSICAO),
				consultar('SELECT COUNT(*) total FROM com_grade WHERE GRADE = :grade', r),
				consultar('SELECT COUNT(*) servicos FROM com_serv_grade WHERE GRADE = :grade', r),
			]);
			estrutura = { itens: itens.map(itemComposicao), total: n(total), servicos: n(qtdServicos) };
		} else {
			estrutura = { bloqueado: true, mensagem: aviso(PERMISSOES.composicao) };
		}

		const t = (v) => String(v ?? '').trim();
		res.json({
			...g, codigo: g.codigo, tipo_nome: nomeTipo(g.tipo), estoque_min: n(g.estoque_min), estoque_max: n(g.estoque_max),
			rotulo_identificacao_1: t(s && s.DESCRICAO_IDENTIFICACAO_1) || 'Identificação 1', rotulo_identificacao_2: t(s && s.DESCRICAO_IDENTIFICACAO_2) || 'Identificação 2',
			variacoes: variacoes.map((v) => ({ codigo: v.codigo, descricao: v.descricao, ativo: v.ativo, valores: v.valores || '', estoque: n(v.estoque) })),
			total_variacoes: n(totais.variacoes), variacoes_ativas: n(totais.ativas), estoque_total: n(totais.estoque), limite_variacoes: LIMITE_VARIACOES,
			precos, composicao: estrutura,
		});
	} catch (erro) {
		console.error('Resumo da grade:', erro);
		res.status(500).json({ message: 'Erro ao montar o resumo da grade.' });
	}
}

/** GET /grade/:id/subprodutos — composição (subprodutos) e serviços da grade. */
async function subprodutos(req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.composicao))) return;
		const g = await gradeDaRota(req, res);
		if (!g) return;
		const [itens, servs] = await Promise.all([composicao(g.codigo), servicos(g.codigo)]);
		res.json({
			grade: g, data: itens.map(itemComposicao), total: itens.length,
			servicos: servs.map((x) => ({ seq: n(x.seq), servico: x.servico, descricao: x.descricao || `Serviço ${x.servico}`, quantidade: n(x.quantidade) })),
		});
	} catch (erro) {
		console.error('Subprodutos da grade:', erro);
		res.status(500).json({ message: 'Erro ao consultar os subprodutos da grade.' });
	}
}

/** GET /grade/:id/processos — processos de produção da grade (banco de produção; base sem a tabela devolve lista vazia). */
async function processos(req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.composicao))) return;
		const g = await gradeDaRota(req, res);
		if (!g) return;
		const banco = `${P()}_producao`;
		const tabelas = await consultar(`SELECT TABLE_NAME nome FROM information_schema.TABLES WHERE TABLE_SCHEMA = :banco AND TABLE_NAME IN ('proces_grade', 'processos')`, { banco });
		const nomes = new Set(tabelas.map((t) => t.nome));
		if (!nomes.has('proces_grade')) {
			return res.json({ grade: g, data: [], total: 0, aviso: 'Esta base não tem o cadastro de processos por grade (módulo de produção do MaestriaTech desktop).' });
		}
		const descricao = nomes.has('processos') ? `TRIM(pr.DESCRICAO)` : 'NULL';
		const juncao = nomes.has('processos') ? `LEFT JOIN \`${banco}\`.processos pr ON pr.CODIGO = pg.PROCESSO` : '';
		const linhas = await consultar(`SELECT pg.PROCESSO processo, ${descricao} descricao FROM \`${banco}\`.proces_grade pg ${juncao} WHERE pg.GRADE = :grade`, { grade: g.codigo });
		res.json({ grade: g, data: linhas.map((l, i) => ({ item: i + 1, processo: l.processo, descricao: l.descricao || `Processo ${l.processo}` })), total: linhas.length });
	} catch (erro) {
		console.error('Processos da grade:', erro);
		res.status(500).json({ message: 'Erro ao consultar os processos da grade.' });
	}
}

/**
 * GET /grade/composicoes?grades=1,2,3 — composição e serviços de várias grades de uma vez (relatório em PDF da
 * listagem com "composição e serviços"). Até 5.000 grades por chamada.
 */
async function composicoes(req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.composicao))) return;
		const grades = [...new Set(String(req.query.grades || '').split(',').map((c) => parseInt(c, 10)).filter((c) => Number.isInteger(c) && c > 0))].slice(0, 5000);
		if (!grades.length) return res.json({ data: {} });
		const [itens, servs] = await Promise.all([
			consultar(`
				SELECT cg.GRADE grade, cg.SEQ seq, cg.SUBPRODUTO produto, TRIM(p.DESCRICAO) descricao, p.ATIVO ativo, cg.QUANTIDADE quantidade, cg.PERDA perda,
				       (SELECT TRIM(u.SIGLA) FROM unid_prod u WHERE u.PRODUTO = p.CODIGO AND ROUND(u.FATOR_QTDE, 6) = 1 ORDER BY u.ITEM LIMIT 1) unidade
				  FROM com_grade cg LEFT JOIN cad_prod p ON p.CODIGO = cg.SUBPRODUTO
				 WHERE cg.GRADE IN (:grades) ORDER BY cg.GRADE, cg.SEQ`, { grades }),
			consultar(`
				SELECT cs.GRADE grade, cs.SEQ seq, cs.SERVICO servico, TRIM(COALESCE(sv.APLICACAO, '')) descricao, cs.QUANTIDADE quantidade
				  FROM com_serv_grade cs LEFT JOIN cad_serv sv ON sv.CODIGO = cs.SERVICO
				 WHERE cs.GRADE IN (:grades) ORDER BY cs.GRADE, cs.SEQ`, { grades }),
		]);
		const data = {};
		const da = (g) => (data[g] = data[g] || { itens: [], servicos: [] });
		itens.forEach((i) => da(i.grade).itens.push(itemComposicao(i)));
		servs.forEach((x) => da(x.grade).servicos.push({ seq: n(x.seq), servico: x.servico, descricao: x.descricao || `Serviço ${x.servico}`, quantidade: n(x.quantidade) }));
		res.json({ data });
	} catch (erro) {
		console.error('Composição das grades:', erro);
		res.status(500).json({ message: 'Erro ao consultar a composição das grades.' });
	}
}

module.exports = { resumo, subprodutos, processos, composicoes, composicao, servicos, PERMISSOES };
