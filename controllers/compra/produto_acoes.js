const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const fornecedorColaborador = require('../../utils/fornecedor_colaborador');
const servicoPrecos = require('../../services/precos');
const estoqueUnidades = require('../../services/estoque/unidades');
const lotesConsultas = require('../../services/estoque/lotes_consultas');
const { ErroEstoque } = require('../../services/estoque/erro');
const { filtrosSetorEstoque } = require('./produto_filtros');

/*
 * Prévia e "Mais ações" da listagem de Cadastros > Produtos (as do menu de contexto da consulta de produtos do SAX
 * desktop, _Shared/Produtos.pas), com as permissões do desktop:
 *
 *   GET  /produto/:id/resumo        prévia: identificação, preços, estoque por empresa/setor, custos, última compra e venda
 *   GET  /produto/:id/clientes      009.07  clientes que compraram (ClientesProd.pas)
 *   GET  /produto/:id/fornecedores  009.12  fornecedores vinculados e últimas compras (FornecProd.pas)
 *   GET  /produto/:id/orcamentos    009.45  orçamentos de venda em aberto com o produto (PedVendaProd.pas)
 *   GET  /produto/:id/regras        009.20 (ICMS) / 009.30 (IPI e II) — regras de tributação que se aplicam ao produto
 *   POST /produto/:id/duplicar      009.21  novo produto com os dados, unidades, preços e setores (sem estoque)
 *   GET  /produto/:id/lotes         009.23  distribuição do produto nos lotes/séries por setor (LotesSeriesProd.pas)
 *   GET  /produto/:id/observacoes   009.27  histórico (observações) do produto (ObsProduto.pas)
 *   POST /produto/:id/observacoes   009.28  inclui uma observação
 *   DELETE /produto/:id/observacoes/:obs  009.29  exclui uma observação
 *   GET  /produto/:id/unidades_distribuicao  009.26  estoque e preço em cada unidade do produto (PrecoEstqUnid.pas)
 *   GET  /produto/:id/estrutura/estoque      009.08  estoque de engenharia: estoque dos componentes e a quantidade
 *                                                   possível de produção (uProdutoEstoqueEngenharia.pas)
 *
 * Preços por cliente (009.22) ficam em GET /produto/:id/precos?cliente= (controllers/compra/produto_precos.js).
 * Estoque, compras e vendas seguem as empresas liberadas para o usuário (utils/filiais_usuario.js).
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const consultar = (sql, replacements, transaction) => publico.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;
const dataIso = (v) => {
	if (!v) return null;
	const t = v instanceof Date ? v.toISOString() : String(v);
	return t.slice(0, 10) > '1900-01-01' ? t.slice(0, 10) : null;
};
const dataValida = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso';
const CAD = 'Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 009 - Cadastro';
const PERMISSOES = {
	clientes: { codigo: '009.07', acao: 'ver os clientes que compraram o produto', caminho: `${CAD} &gt; Marcar Clientes que compraram este produto (009.07)` },
	custos: { codigo: '009.11', acao: 'ver os custos do produto', caminho: `${CAD} &gt; Marcar Visualizar custos (009.11)` },
	fornecedores: { codigo: '009.12', acao: 'ver os fornecedores do produto', caminho: `${CAD} &gt; Marcar Fornecedores deste produto (baseado nas últimas compras) (009.12)` },
	icms: { codigo: '009.20', acao: 'ver as regras de ICMS do produto', caminho: `${CAD} &gt; Marcar Regras de tributação do ICMS aplicáveis a este produto (009.20)` },
	duplicar: { codigo: '009.21', acao: 'duplicar produtos', caminho: `${CAD} &gt; Marcar Duplicar produto (009.21)` },
	ipi: { codigo: '009.30', acao: 'ver as regras de IPI e II do produto', caminho: `${CAD} &gt; Marcar Regras de tributação do IPI e II aplicáveis a este produto (009.30)` },
	lotes: { codigo: '009.23', acao: 'ver a distribuição do produto nos lotes e séries', caminho: `${CAD} &gt; Marcar Distribuição do produto nas(os) Séries/Lotes (009.23)` },
	obs_consultar: { codigo: '009.27', acao: 'consultar o histórico (observações) do produto', caminho: `${CAD} &gt; Marcar Consultar observações (009.27)` },
	obs_inserir: { codigo: '009.28', acao: 'incluir observações no histórico do produto', caminho: `${CAD} &gt; Marcar Inserir observações (009.28)` },
	obs_excluir: { codigo: '009.29', acao: 'excluir observações do histórico do produto', caminho: `${CAD} &gt; Marcar Excluir observações (009.29)` },
	orcamentos: { codigo: '009.45', acao: 'ver os orçamentos com o produto', caminho: `${CAD} &gt; Marcar Consultar - Acesso Orçamentos (009.45)` },
	estrutura: { codigo: '009.08', acao: 'consultar a estrutura (composição) dos produtos', caminho: `${CAD} &gt; Marcar Subprodutos que compõe este produto (009.08)` },
	unidades: { codigo: '009.26', acao: 'ver o preço e o estoque do produto por unidade de medida', caminho: `${CAD} &gt; Marcar Preços/Estoque Atual do produto por Unidade de medida (009.26)` },
};
const aviso = (p) => `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${p.caminho}</small>`;
const pode = async (req, p) => req.supervisor === 'S' || helper.verificarPermissao(p.codigo, req.userId);
async function exigir(req, res, p) {
	if (await pode(req, p)) return true;
	res.status(403).json({ message: aviso(p) });
	return false;
}

// Vendedor sem "ver vendas de outros vendedores" (017.13 / 395.03) vê só as próprias, como no desktop
async function soAsProprias(req) {
	if (req.supervisor === 'S') return false;
	const [a, b] = await Promise.all([helper.verificarPermissao('017.13', req.userId), helper.verificarPermissao('395.03', req.userId)]);
	return !a && !b;
}

async function produtoDaRota(req, res) {
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	const [p] = await consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao, GRUPO grupo, SUBGRUPO subgrupo, MARCA marca, CLASS_FISCAL class_fiscal, TIPO tipo
		FROM cad_prod WHERE CODIGO = :codigo`, { codigo });
	if (!p) { res.status(404).json({ message: 'Produto não encontrado.' }); return null; }
	return p;
}

const paginacao = (q, padrao = 50) => ({
	limit: Math.min(Math.max(parseInt(q.limit, 10) || padrao, 1), 500),
	offset: Math.max(parseInt(q.offset, 10) || 0, 0),
});

/** GET /produto/:id/resumo — dados da prévia da listagem. */
module.exports.resumo = async function (req, res) {
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const [p] = await consultar(`
			SELECT p.CODIGO codigo, TRIM(p.DESCRICAO) descricao, TRIM(p.NUM_ORIGINAL) referencia, TRIM(p.NUM_FABRICANTE) num_fabricante,
			       TRIM(p.OUTRO_COD) outro_cod, p.ATIVO ativo, p.TIPO tipo, p.CUSTO_MEDIO custo_medio, p.ULT_CUSTO ult_custo,
			       p.ESTOQUE_MIN estoque_min, p.ESTOQUE_MAX estoque_max, p.CONTR_LOTE_SERIE lote_serie,
			       IF(p.DESTACAR_GRID = 'S', 'S', 'N') destacar_grid,
			       TRIM(g.NOME) grupo, TRIM(sg.DESCRICAO) subgrupo, TRIM(m.DESCRICAO) marca, TRIM(cf.NCM) ncm,
			       IF(p.DATA_CADASTRO > '1900-01-01', DATE_FORMAT(p.DATA_CADASTRO, '%Y-%m-%d'), NULL) data_cadastro
			  FROM cad_prod p
			  LEFT JOIN cad_pgru g ON g.CODIGO = p.GRUPO AND p.GRUPO > 0
			  LEFT JOIN subgrupos sg ON sg.COD_GRUPO = p.GRUPO AND sg.CODIGO = p.SUBGRUPO AND p.SUBGRUPO > 0
			  LEFT JOIN cad_pmar m ON m.CODIGO = p.MARCA AND p.MARCA > 0
			  LEFT JOIN class_fiscal cf ON cf.CODIGO = p.CLASS_FISCAL AND p.CLASS_FISCAL > 0
			 WHERE p.CODIGO = :codigo`, { codigo }).catch(async (erro) => {
			// Bases antigas sem alguma das tabelas auxiliares: devolve sem os nomes
			console.error('Resumo do produto (nomes):', erro.message);
			return consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao, TRIM(NUM_ORIGINAL) referencia, TRIM(NUM_FABRICANTE) num_fabricante, ATIVO ativo,
				CUSTO_MEDIO custo_medio, ULT_CUSTO ult_custo FROM cad_prod WHERE CODIGO = :codigo`, { codigo });
		});
		if (!p) return res.status(404).json({ message: 'Produto não encontrado.' });
		const r = { produto: codigo, hoje: hoje() };
		// Setores que o usuário vê (ativos, empresas liberadas e setores do usuário), como o painel de estoque do desktop
		const setoresEstoque = await filtrosSetorEstoque(req);

		const [unidades, precos, estoque] = await Promise.all([
			consultar(`SELECT CODIGO codigo, TRIM(SIGLA) sigla, TRIM(DESCRICAO) descricao, FATOR_QTDE fator_qtde, FATOR_VAL fator_val, PADR_ENT padr_ent, PADR_SAI padr_sai, TRIM(CODIGO_BARRAS) codigo_barras
				FROM unid_prod WHERE PRODUTO = :produto ORDER BY ITEM`, r),
			consultar(`SELECT t.CODIGO tabela, TRIM(t.DESCRICAO) nome, pt.PRECO preco, pt.PROMOCAO promocao, pt.VALID_PROM valid_prom, pt.PROMOCIONAL_MARCADO promocional
				FROM prod_tabprecos pt JOIN tab_precos t ON t.CODIGO = pt.TABELA AND COALESCE(t.ATIVO, 'S') = 'S'
				WHERE pt.PRODUTO = :produto AND IFNULL(pt.LIG_PROD_REFERENCIA, 0) = 0 ORDER BY t.CODIGO`, r),
			consultar(`SELECT st.FILIAL filial, TRIM(COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.RAZAO_SOCIAL)) empresa, st.CODIGO setor, TRIM(st.NOME) setor_nome,
				st.EST_ATUAL est_atual,
				SUM(ps.ESTOQUE * IF(ps.FATOR_QTDE > 0, ps.FATOR_QTDE, 1)) estoque
				FROM ${PRI()}.prod_setor ps
				JOIN ${PRI()}.setores st ON st.CODIGO = ps.SETOR
				LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = st.FILIAL
				WHERE ps.PRODUTO = :produto AND IFNULL(ps.LIG_COD_REFERENCIA, 0) = 0 AND ${setoresEstoque.condicaoSetores}
				GROUP BY st.FILIAL, st.CODIGO HAVING estoque <> 0 ORDER BY st.FILIAL, st.NOME`, r),
		]);
		// Preço na unidade de saída padrão (o preço da tabela é por unidade básica)
		const saida = unidades.find((u) => u.padr_sai === 'S') || unidades[0];
		const fatorVal = saida ? n(saida.fator_val) || 1 : 1;
		const promocaoValida = (x) => x.promocional === 'S' && n(x.promocao) > 0 && (!dataIso(x.valid_prom) || dataIso(x.valid_prom) >= r.hoje);

		const ff = await filiais.condicao(req, 'nf.FILIAL');
		// Quantidade, unidade e unitário na unidade do documento (mvto_produtos guarda a quantidade na unidade base)
		const nota = (tipoTransacao, cliFor) => consultar(`SELECT nf.CODIGO codigo, nf.NUMERO_NF numero, nf.DATA_EMISSAO data, ${estoqueUnidades.sql.colunasItem('m')},
				TRIM(${cliFor === 'F' ? 'f.RAZAO_SOCIAL' : "COALESCE(NULLIF(TRIM(c.APELIDO), ''), c.NOME)"}) participante
			FROM ${PRI()}.mvto_produtos m
			JOIN ${PRI()}.cad_nf nf ON nf.CODIGO = m.CHAVE_MVTO
			JOIN ${PRI()}.transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL AND t.TIPO = '${tipoTransacao}'
			${cliFor === 'F' ? 'LEFT JOIN cad_forn f ON f.CODIGO = nf.CODIGO_CLI_FOR' : 'LEFT JOIN cad_clie c ON c.CODIGO = nf.CODIGO_CLI_FOR'}
			WHERE m.PRODUTO = :produto AND m.TIPO = 'F' AND COALESCE(m.CANCELADA, 'N') = 'N' AND COALESCE(nf.CANCELADA, 'N') <> 'S' AND nf.CLI_FOR = '${cliFor}'${ff}
			ORDER BY m.DATA_MVTO DESC, nf.CODIGO DESC LIMIT 1`, r);
		const [[compra], [venda], [orc]] = await Promise.all([
			nota('C', 'F'), nota('V', 'C'),
			consultar(`SELECT COUNT(DISTINCT o.CODIGO) orcamentos, COALESCE(SUM(po.QUANTIDADE - IFNULL(po.QTDE_MOV, 0)), 0) quantidade
				FROM ${PRI()}.pro_orca po JOIN ${PRI()}.cad_orca o ON o.CODIGO = po.ORCAMENTO
				WHERE po.PRODUTO = :produto AND o.SITUACAO = 'EA'${await filiais.condicao(req, 'o.FILIAL')}`, r),
		]);
		const verCusto = await pode(req, PERMISSOES.custos);
		// Casas decimais da empresa do login (parâmetros da empresa DECIMAL_PROD_QTDE / DECIMAL_PROD_UNIT)
		const empresa = await require('../../utils/parametros_cliente').empresaDoLogin();
		const casas = (v, padrao) => (v === null || v === undefined || v === '' ? padrao : Math.min(Math.max(n(v), 0), 7));
		const decimais = { quantidade: casas(empresa && empresa.DECIMAL_PROD_QTDE, 3), unitario: casas(empresa && empresa.DECIMAL_PROD_UNIT, 2) };
		const atual = (e) => !setoresEstoque.temSetorAtual || e.est_atual === 'X';
		const mov = (x) => (x ? { codigo: x.codigo, numero: x.numero, data: dataIso(x.data), unitario: n(x.unitario), ...estoqueUnidades.camposItem(x), participante: x.participante || '' } : null);

		res.json({
			...p, codigo: helper.verificarCodificarPk(p.codigo), custo_medio: undefined, ult_custo: undefined,
			unidades: unidades.map((u) => ({ sigla: u.sigla, descricao: u.descricao, fator_qtde: n(u.fator_qtde), entrada: u.padr_ent === 'S', saida: u.padr_sai === 'S', codigo_barras: u.codigo_barras || '' })),
			precos: precos.map((x) => ({ tabela: x.tabela, nome: x.nome, preco: r2(n(x.preco) * fatorVal), promocao: promocaoValida(x) ? r2(n(x.promocao) * fatorVal) : null, validade_promocao: promocaoValida(x) ? dataIso(x.valid_prom) : null })),
			unidade_preco: saida ? saida.sigla : '',
			// estoque_atual: o setor entra no estoque atual (setores.EST_ATUAL; sem nenhum setor marcado, todos entram)
			estoque: estoque.map((e) => ({ filial: e.filial, empresa: e.empresa || `Empresa ${e.filial}`, setor: e.setor, setor_nome: e.setor_nome, estoque_atual: atual(e), estoque: n(e.estoque) })),
			estoque_atual: estoque.filter(atual).reduce((s, e) => s + n(e.estoque), 0),
			estoque_total: estoque.reduce((s, e) => s + n(e.estoque), 0),
			custos: verCusto ? { custo_medio: n(p.custo_medio), ultimo_custo: n(p.ult_custo) } : { bloqueado: true, mensagem: aviso(PERMISSOES.custos) },
			ultima_compra: verCusto ? mov(compra) : (compra ? { ...mov(compra), unitario: null } : null),
			ultima_venda: mov(venda),
			orcamentos_abertos: { orcamentos: n(orc.orcamentos), quantidade: n(orc.quantidade) },
			decimais,
		});
	} catch (erro) {
		console.error('Resumo do produto:', erro);
		res.status(500).json({ message: 'Erro ao montar o resumo do produto.' });
	}
};

/** GET /produto/:id/clientes?data_inicial=&data_final=&texto= — clientes que compraram (agrupado por cliente). */
module.exports.clientes = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.clientes))) return;
		const p = await produtoDaRota(req, res);
		if (!p) return;
		const { limit, offset } = paginacao(req.query);
		const [param] = await consultar(`SELECT MESES_CLIENTE_COMPRARAM_PRODUTO m FROM ${PRI()}.parametros LIMIT 1`);
		const meses = n(param && param.m);
		let ini = dataValida(req.query.data_inicial);
		if (!ini && req.query.data_inicial === undefined && meses > 0) {
			const d = new Date(); d.setMonth(d.getMonth() - meses); ini = d.toISOString().slice(0, 10);
		}
		const fim = dataValida(req.query.data_final);
		const texto = String(req.query.texto || '').trim();
		const r = { produto: p.codigo, limit, offset, ini, fim, texto: `%${texto}%`, usuario: Number(req.userId) || 0 };
		const filtros = [
			ini ? 'AND nf.DATA_EMISSAO >= :ini' : '', fim ? 'AND nf.DATA_EMISSAO <= :fim' : '',
			texto ? 'AND (c.NOME LIKE :texto OR c.APELIDO LIKE :texto OR c.CPF LIKE :texto)' : '',
			(await soAsProprias(req)) ? 'AND nf.VEND1 = :usuario' : '',
			await filiais.condicao(req, 'nf.FILIAL'),
		].join(' ');
		const base = `FROM ${PRI()}.mvto_produtos m
			JOIN ${PRI()}.cad_nf nf ON nf.CODIGO = m.CHAVE_MVTO
			JOIN ${PRI()}.transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL AND t.TIPO = 'V'
			LEFT JOIN cad_clie c ON c.CODIGO = nf.CODIGO_CLI_FOR
			WHERE m.PRODUTO = :produto AND m.TIPO = 'F' AND COALESCE(nf.CANCELADA, 'N') <> 'S' AND nf.CLI_FOR = 'C' ${filtros}`;
		const [[tot], linhas, [sigla]] = await Promise.all([
			consultar(`SELECT COUNT(DISTINCT nf.CODIGO_CLI_FOR) total ${base}`, r),
			consultar(`SELECT nf.CODIGO_CLI_FOR cliente, MAX(TRIM(c.NOME)) nome, MAX(TRIM(c.APELIDO)) apelido, MAX(TRIM(c.CIDADE)) cidade, MAX(TRIM(c.ESTADO)) estado,
				COUNT(DISTINCT nf.CODIGO) compras, SUM(m.QUANTIDADE) quantidade, SUM(m.TOTAL) valor, MAX(nf.DATA_EMISSAO) ultima,
				SUBSTRING_INDEX(GROUP_CONCAT(m.VALOR_UNITARIO ORDER BY nf.DATA_EMISSAO DESC, nf.CODIGO DESC), ',', 1) ultimo_preco
				${base} GROUP BY nf.CODIGO_CLI_FOR ORDER BY ultima DESC LIMIT :limit OFFSET :offset`, r),
			consultar(`SELECT ${estoqueUnidades.sql.siglaBase(':produto')} sigla`, r),
		]);
		// Notas em unidades diferentes só somam na unidade base: quantidade e último preço por unidade base (unidade)
		res.json({
			total: n(tot.total), data_inicial: ini || null, meses_padrao: meses, unidade: (sigla && sigla.sigla) || '',
			data: linhas.map((l) => ({ cliente: helper.verificarCodificarPk(l.cliente), nome: l.nome || '', apelido: l.apelido || '', cidade: l.cidade || '', estado: l.estado || '', compras: n(l.compras), quantidade: n(l.quantidade), unidade: (sigla && sigla.sigla) || '', valor: r2(l.valor), ultimo_preco: n(l.ultimo_preco), ultima: dataIso(l.ultima) })),
		});
	} catch (erro) {
		console.error('Clientes do produto:', erro);
		res.status(500).json({ message: 'Erro ao consultar os clientes que compraram o produto.' });
	}
};

/** GET /produto/:id/fornecedores — fornecedores vinculados (for_prod) e as últimas compras (notas de compra). */
module.exports.fornecedores = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.fornecedores))) return;
		const p = await produtoDaRota(req, res);
		if (!p) return;
		const r = { produto: p.codigo };
		const verCusto = await pode(req, PERMISSOES.custos);
		const [vinculados, compras] = await Promise.all([
			consultar(`SELECT fp.FORNECEDOR fornecedor, TRIM(f.RAZAO_SOCIAL) razao_social, TRIM(f.NOME_FANTASIA) nome_fantasia, TRIM(fp.COD_PROD) codigo_fornecedor,
				fp.ULT_COMPRA ultima_compra, fp.ULT_CUSTO ultimo_custo
				FROM ${PRI()}.for_prod fp LEFT JOIN cad_forn f ON f.CODIGO = fp.FORNECEDOR
				WHERE fp.PRODUTO = :produto${await fornecedorColaborador.condicao(req, 'fp.FORNECEDOR')} ORDER BY fp.ULT_COMPRA DESC LIMIT 100`, r),
			consultar(`SELECT nf.CODIGO nota_codigo, nf.NUMERO_NF nota, nf.DATA_EMISSAO data, nf.CODIGO_CLI_FOR fornecedor, TRIM(f.RAZAO_SOCIAL) razao_social, TRIM(f.NOME_FANTASIA) nome_fantasia,
				${estoqueUnidades.sql.colunasItem('m')}
				FROM ${PRI()}.mvto_produtos m
				JOIN ${PRI()}.cad_nf nf ON nf.CODIGO = m.CHAVE_MVTO
				JOIN ${PRI()}.transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL AND t.TIPO = 'C'
				LEFT JOIN cad_forn f ON f.CODIGO = nf.CODIGO_CLI_FOR
				WHERE m.PRODUTO = :produto AND m.TIPO = 'F' AND COALESCE(nf.CANCELADA, 'N') <> 'S' AND nf.CLI_FOR = 'F'
				${await filiais.condicao(req, 'nf.FILIAL')}${await fornecedorColaborador.condicao(req, 'nf.CODIGO_CLI_FOR')}
				ORDER BY nf.DATA_EMISSAO DESC, nf.CODIGO DESC LIMIT 50`, r),
		]);
		const nome = (x) => String(x.nome_fantasia || '').trim() || String(x.razao_social || '').trim() || `Fornecedor ${x.fornecedor}`;
		res.json({
			vinculados: vinculados.map((v) => ({ fornecedor: helper.verificarCodificarPk(v.fornecedor), nome: nome(v), razao_social: v.razao_social || '', codigo_fornecedor: v.codigo_fornecedor || '', ultima_compra: dataIso(v.ultima_compra), ultimo_custo: verCusto ? n(v.ultimo_custo) : null })),
			compras: compras.map((c) => ({ nota_codigo: c.nota_codigo, nota: c.nota, data: dataIso(c.data), fornecedor: helper.verificarCodificarPk(c.fornecedor), nome: nome(c), ...estoqueUnidades.camposItem(c), unitario: verCusto ? n(c.unitario) : null })),
		});
	} catch (erro) {
		console.error('Fornecedores do produto:', erro);
		res.status(500).json({ message: 'Erro ao consultar os fornecedores do produto.' });
	}
};

/** GET /produto/:id/orcamentos — orçamentos de venda em aberto com o produto e a quantidade pendente. */
module.exports.orcamentos = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.orcamentos))) return;
		const p = await produtoDaRota(req, res);
		if (!p) return;
		const { limit, offset } = paginacao(req.query);
		const r = { produto: p.codigo, limit, offset, usuario: Number(req.userId) || 0 };
		const restricao = [(await soAsProprias(req)) ? 'AND o.VENDEDOR = :usuario' : '', await filiais.condicao(req, 'o.FILIAL')].join(' ');
		const base = `FROM ${PRI()}.pro_orca po
			JOIN ${PRI()}.cad_orca o ON o.CODIGO = po.ORCAMENTO
			LEFT JOIN cad_clie c ON c.CODIGO = o.CLIENTE
			LEFT JOIN cad_vend v ON v.CODIGO = o.VENDEDOR
			WHERE po.PRODUTO = :produto AND o.SITUACAO = 'EA' AND po.APROVADO IN ('A', 'C', 'G', 'P') ${restricao}`;
		const [[tot], linhas] = await Promise.all([
			consultar(`SELECT COUNT(*) total, COALESCE(SUM(po.QUANTIDADE - IFNULL(po.QTDE_MOV, 0)), 0) quantidade ${base}`, r),
			consultar(`SELECT o.CODIGO orcamento, o.TIPO tipo, o.DATA_CADASTRO data, o.DATA_VALIDADE validade, TRIM(COALESCE(NULLIF(TRIM(c.APELIDO), ''), c.NOME)) cliente,
				TRIM(COALESCE(NULLIF(TRIM(v.APELIDO), ''), v.NOME)) vendedor, po.QUANTIDADE - IFNULL(po.QTDE_MOV, 0) quantidade, TRIM(po.UNIDADE) unidade, po.UNITARIO unitario
				${base} ORDER BY o.DATA_CADASTRO DESC, o.CODIGO DESC LIMIT :limit OFFSET :offset`, r).catch(() => consultar(`SELECT o.CODIGO orcamento, o.TIPO tipo, o.DATA_CADASTRO data,
				TRIM(COALESCE(NULLIF(TRIM(c.APELIDO), ''), c.NOME)) cliente, TRIM(COALESCE(NULLIF(TRIM(v.APELIDO), ''), v.NOME)) vendedor, po.QUANTIDADE - IFNULL(po.QTDE_MOV, 0) quantidade
				${base} ORDER BY o.DATA_CADASTRO DESC, o.CODIGO DESC LIMIT :limit OFFSET :offset`, r)),
		]);
		res.json({
			total: n(tot.total), quantidade: n(tot.quantidade),
			data: linhas.map((l) => ({ orcamento: helper.verificarCodificarPk(l.orcamento), tipo: n(l.tipo), data: dataIso(l.data), validade: dataIso(l.validade), cliente: l.cliente || '', vendedor: l.vendedor || '', quantidade: n(l.quantidade), unidade: l.unidade || '', unitario: l.unitario === undefined ? null : n(l.unitario) })),
		});
	} catch (erro) {
		console.error('Orçamentos do produto:', erro);
		res.status(500).json({ message: 'Erro ao consultar os orçamentos com o produto.' });
	}
};

/** GET /produto/:id/regras?tipo=icms|ipi — regras de tributação que valem para o produto (RegrasICMSProd.pas / RegrasIPIeIIProd.pas): as de todas as empresas e as das liberadas ao usuário. */
module.exports.regras = async function (req, res) {
	try {
		const ipi = req.query.tipo === 'ipi';
		if (!(await exigir(req, res, ipi ? PERMISSOES.ipi : PERMISSOES.icms))) return;
		const p = await produtoDaRota(req, res);
		if (!p) return;
		const tabela = ipi ? 'regras_ipi_ii' : 'regras_icms';
		const itens = ipi ? 'itens_regra_ipi_ii' : 'itens_regra_icms';
		const r = { produto: p.codigo, grupo: n(p.grupo), subgrupo: n(p.subgrupo), marca: n(p.marca), class_fiscal: n(p.class_fiscal), posicao: n(p.tipo) + 1 };
		const liberadas = await filiais.permitidas(req);
		const porEmpresa = liberadas === null ? '1 = 1' : `IFNULL(FILIAL, 0) IN (${[0, ...liberadas].join(',')})`;
		const linhas = await consultar(`SELECT * FROM ${tabela}
			WHERE ${porEmpresa} AND (APLIC_PROD = 'G'
			   OR (APLIC_PROD = 'C' AND GRUPO IN (0, :grupo) AND SUBGRUPO IN (0, :subgrupo) AND MARCA IN (0, :marca) AND CLASS_FISCAL IN (0, :class_fiscal) AND SUBSTR(TIPO_PROD, :posicao, 1) = 'S')
			   OR (APLIC_PROD = 'E' AND ((SUBAPLIC_PROD = 'P' AND CODIGO IN (SELECT REGRA FROM ${itens} WHERE COD_ITEM = :produto))
			        OR (SUBAPLIC_PROD = 'C' AND CODIGO IN (SELECT REGRA FROM ${itens} WHERE COD_ITEM = :class_fiscal))
			        OR (SUBAPLIC_PROD = 'G' AND CODIGO IN (SELECT REGRA FROM ${itens} WHERE COD_ITEM = :grupo)))))
			ORDER BY CODIGO`, r);
		const aplicacao = (l) => ({ G: 'Todos os produtos', C: 'Produtos com as características da regra', E: { P: 'Este produto (específico)', C: 'A classificação fiscal do produto', G: 'O grupo do produto' }[l.SUBAPLIC_PROD] || 'Específica' }[l.APLIC_PROD] || '');
		res.json({
			tipo: ipi ? 'ipi' : 'icms',
			data: linhas.map((l) => ({
				codigo: l.CODIGO, descricao: String(l.DESCRICAO || l.NOME || `Regra ${l.CODIGO}`).trim(), aplicacao: aplicacao(l),
				detalhes: Object.fromEntries(Object.entries(l).filter(([k, v]) => /ALIQ|CST|CFOP|REDU|MVA|ESTADO|UF|DESTINO|ORIGEM|ENQUAD/i.test(k) && v !== null && v !== '' && !(v instanceof Buffer)).slice(0, 12)),
			})),
		});
	} catch (erro) {
		console.error('Regras do produto:', erro);
		res.status(500).json({ message: 'Erro ao consultar as regras de tributação do produto.' });
	}
};

// ---------- Duplicar produto (009.21), como Duplicaresteproduto1Click do desktop ----------

// Campos copiados do cadastro (os que existirem na base) e os que o produto novo começa zerados. Como o desktop
// (Produtos.pas Duplicaresteproduto1Click, conferido em 29/11/2026), NÃO são copiados: o destaque na listagem
// (DESTACAR_GRID), os anexos, os códigos extras, a comissão de montagem, a classificação e o local/estoque mínimo por
// setor diferentes do que vem em prod_setor (o local por setor vem junto com os setores, sem o estoque)
const COPIADOS = ['GRADE', 'GRUPO', 'DESCRICAO', 'DESCR_REDUZ', 'NUM_ORIGINAL', 'APLICACAO', 'CUSTO_MEDIO', 'DATA_LANCAMENTO', 'INDEXADO', 'PPB', 'MARCA', 'ORIGEM',
	'USAR_DESC', 'ATIVO', 'NIVEL', 'MOV_SALDO', 'MSG_PRODUTO', 'OBSERVACOES1', 'OBSERVACOES2', 'OBSERVACOES3', 'SUBGRUPO', 'GARANTIA', 'PESO', 'PESO_LIQUIDO', 'PESO_BRUTO', 'TIPO',
	'CONTR_LOTE_SERIE', 'CLASS_FISCAL', 'ESTOQUE_MIN', 'ESTOQUE_MAX', 'OUTRO_COD', 'VAL_INCLUSAO_DIG', 'JUST_INCLUSAO_DIG', 'PORCAO', 'UND_PORCAO', 'MED_INT', 'MED_DEC',
	'MED_UTIL', 'PRODUTO_SEM_GTIN', 'USO_CONSUMO_PESSOAL', 'TIPO_ITEM_SPED'];
// Custo do produto novo (sem compra, sem bloqueio de recálculo) vem do serviço único de preços
const ZERADOS = { ...servicoPrecos.custoMedio.CUSTO_PRODUTO_NOVO, NO_SITE: 'N' };
// Tabelas filhas copiadas: banco, tabela, coluna do produto e colunas que não são copiadas (chave e sincronização)
const FILHAS = [
	['publico', 'beneficio_fiscal_produto', 'PRODUTO_ID', ['ID']],
	['publico', 'nutri_prod', 'PRODUTO', ['CODIGO', 'SINCRONIZADO']],
	['publico', 'carac_prod', 'PRODUTO', ['CODIGO', 'SINCRONIZADO']],
	['publico', 'com_prod', 'PRODUTO', ['CODIGO', 'SINCRONIZADO']],
	['publico', 'com_serv', 'PRODUTO', ['CODIGO', 'SINCRONIZADO']],
];

async function colunas(banco, tabela, transaction) {
	const linhas = await consultar(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = :tabela ORDER BY ORDINAL_POSITION`,
		{ banco: `${P()}_${banco}`, tabela }, transaction);
	return linhas.map((l) => l.c);
}

/** POST /produto/:id/duplicar — cria o produto novo e devolve { codigo, descricao }. */
module.exports.duplicar = async function (req, res) {
	if (!(await exigir(req, res, PERMISSOES.duplicar))) return;
	const t = await publico.transaction();
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const [origem] = await consultar('SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM cad_prod WHERE CODIGO = :codigo', { codigo }, t);
		if (!origem) { await t.rollback(); return res.status(404).json({ message: 'Produto não encontrado.' }); }
		const existentes = await colunas('publico', 'cad_prod', t);
		const copiar = COPIADOS.filter((c) => existentes.includes(c));
		const zerar = Object.entries(ZERADOS).filter(([c]) => existentes.includes(c));
		const extras = [...zerar.map(([c]) => c), ...(existentes.includes('DATA_CADASTRO') ? ['DATA_CADASTRO'] : [])];
		const valores = [...zerar.map(([c]) => `:z_${c}`), ...(existentes.includes('DATA_CADASTRO') ? [':hoje'] : [])];
		const repl = { codigo, hoje: hoje(), ...Object.fromEntries(zerar.map(([c, v]) => [`z_${c}`, v])) };
		const [novo] = await publico.query(`INSERT INTO cad_prod (${[...copiar, ...extras].join(', ')}) SELECT ${[...copiar, ...valores].join(', ')} FROM cad_prod WHERE CODIGO = :codigo`,
			{ replacements: repl, transaction: t, type: QueryTypes.INSERT });
		if (existentes.includes('NUM_FABRICANTE')) {
			await publico.query('UPDATE cad_prod SET NUM_FABRICANTE = LPAD(CODIGO, 6, \'0\') WHERE CODIGO = :novo', { replacements: { novo }, transaction: t });
		}

		// Unidades (com mapa unidade antiga -> nova, usado pelos preços e setores)
		const unidCols = (await colunas('publico', 'unid_prod', t)).filter((c) => !['CODIGO', 'PRODUTO', 'SINCRONIZADO', 'MERCOS_ID'].includes(c));
		const unidades = await consultar('SELECT CODIGO codigo FROM unid_prod WHERE PRODUTO = :codigo ORDER BY CODIGO', { codigo }, t);
		const mapa = {};
		for (const u of unidades) {
			const [id] = await publico.query(`INSERT INTO unid_prod (PRODUTO, ${unidCols.join(', ')}) SELECT :novo, ${unidCols.join(', ')} FROM unid_prod WHERE CODIGO = :u`,
				{ replacements: { novo, u: u.codigo }, transaction: t, type: QueryTypes.INSERT });
			mapa[u.codigo] = id;
		}
		const deUnidade = (coluna) => `CASE ${coluna} ${Object.entries(mapa).map(([a, b]) => `WHEN ${Number(a)} THEN ${Number(b)}`).join(' ')} ELSE ${coluna} END`;
		const unidadeMapeada = (coluna) => (Object.keys(mapa).length ? deUnidade(coluna) : coluna);

		// Preços por tabela, descontos máximos e margens do produto: pelo serviço único de preços
		await servicoPrecos.duplicarPrecosProduto(codigo, novo, { transaction: t, unidade: unidadeMapeada });

		// Demais filhas
		for (const [banco, tabela, colProduto, fora] of FILHAS) {
			const cols = (await colunas(banco, tabela, t)).filter((c) => c !== colProduto && !fora.includes(c));
			if (!cols.length) continue;
			await publico.query(`INSERT INTO ${P()}_${banco}.${tabela} (${colProduto}, ${cols.join(', ')}) SELECT :novo, ${cols.join(', ')} FROM ${P()}_${banco}.${tabela} WHERE ${colProduto} = :codigo`,
				{ replacements: { novo, codigo }, transaction: t });
		}

		// Setores do produto, sem o estoque (o produto novo começa zerado)
		await publico.query(`INSERT INTO ${PRI()}.prod_setor (PRODUTO, SETOR, LOCAL_PRODUTO, FATOR_QTDE, ID_UNID_PROD, ESTOQUE)
			SELECT :novo, SETOR, LOCAL_PRODUTO, IF(FATOR_QTDE > 0, FATOR_QTDE, 1), ${unidadeMapeada('ID_UNID_PROD')}, 0 FROM ${PRI()}.prod_setor WHERE PRODUTO = :codigo AND IFNULL(LIG_COD_REFERENCIA, 0) = 0`,
		{ replacements: { novo, codigo }, transaction: t });

		await t.commit();
		await auditoria.registrar(req, {
			tabela: 'cad_prod', entidade: 'Produto', registroId: novo, acao: 'I', descricao: `${origem.descricao} (duplicado do produto ${codigo})`,
			depois: { descricao: origem.descricao, origem: `Produto ${codigo}` }, rotulos: { descricao: 'Descrição', origem: 'Duplicado de' },
		});
		res.status(201).json({ codigo: helper.verificarCodificarPk(novo), descricao: origem.descricao, message: `O produto ${codigo} foi duplicado. Novo produto: ${novo}.` });
	} catch (erro) {
		await t.rollback().catch(() => {});
		console.error('Duplicar produto:', erro);
		res.status(500).json({ message: 'Não foi possível duplicar o produto agora.' });
	}
};

// ---------- Distribuição em lotes e séries (009.23), como ppDistribLoteSerieClick do desktop ----------

/** GET /produto/:id/lotes — saldo por lote/série e setor (só empresas liberadas); controla=false para produto sem lote. */
module.exports.lotes = async function (req, res) {
	if (!(await exigir(req, res, PERMISSOES.lotes))) return;
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const d = await lotesConsultas.distribuicao(req, codigo);
		res.json({ ...d, controla: d.produto.controla, ...(d.produto.controla ? {} : { message: 'Este produto não controla lote/série.' }) });
	} catch (erro) {
		if (erro instanceof ErroEstoque) return res.status(erro.status).json({ message: erro.message });
		console.error('Lotes do produto:', erro);
		res.status(500).json({ message: 'Erro ao consultar a distribuição do produto nos lotes e séries.' });
	}
};

// ---------- Histórico (observações) do produto: 009.27 consultar, 009.28 inserir, 009.29 excluir (ObsProduto.pas) ----------

// A tabela obs_prod é latin1 (desktop): troca a pontuação tipográfica comum e o que não couber vira "?"
const TROCAS_LATIN1 = { '—': '-', '–': '-', '‘': "'", '’': "'", '“': '"', '”': '"', '…': '...', '•': '-' };
const paraLatin1 = (t) => String(t ?? '').replace(/[^\x00-\xff]/gu, (c) => TROCAS_LATIN1[c] ?? '?');
const LIMITE_OBS = 255;
const ROTULOS_OBS = { observacao: 'Observação', data: 'Data', hora: 'Hora', usuario: 'Usuário' };
const agoraSp = () => {
	const [data, hora] = new Date().toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).split(' ');
	return { data, hora };
};

/** Texto da observação validado (como o Memo do desktop: até 255 caracteres, sem só espaços); devolve { texto, erro }. */
function validarObservacao(valor) {
	const texto = paraLatin1(String(valor ?? '').replace(/\r\n?/g, '\n')).trim();
	if (!texto) return { erro: 'Informe a observação.' };
	if (texto.length > LIMITE_OBS) return { erro: `A observação tem ${texto.length} caracteres; o limite é ${LIMITE_OBS}.` };
	return { texto };
}

/** GET /produto/:id/observacoes — mais recentes primeiro (data e hora), como o desktop; limit/offset. */
module.exports.observacoes = async function (req, res) {
	if (!(await exigir(req, res, PERMISSOES.obs_consultar))) return;
	try {
		const p = await produtoDaRota(req, res);
		if (!p) return;
		const { limit, offset } = paginacao(req.query);
		const [data, [{ total }], podeInserir, podeExcluir] = await Promise.all([
			consultar(`SELECT o.CODIGO codigo, DATE_FORMAT(o.DATA_CADASTRO, '%Y-%m-%d') data, TIME_FORMAT(o.HORA_CADASTRO, '%H:%i:%s') hora,
				o.USUARIO usuario, TRIM(COALESCE(NULLIF(TRIM(v.APELIDO), ''), v.NOME, '')) usuario_nome, o.OBSERVACAO observacao
				FROM ${PRI()}.obs_prod o LEFT JOIN cad_vend v ON v.CODIGO = o.USUARIO
				WHERE o.PRODUTO = :produto ORDER BY o.DATA_CADASTRO DESC, o.HORA_CADASTRO DESC, o.CODIGO DESC LIMIT :limit OFFSET :offset`,
			{ produto: p.codigo, limit, offset }),
			consultar(`SELECT COUNT(*) total FROM ${PRI()}.obs_prod WHERE PRODUTO = :produto`, { produto: p.codigo }),
			pode(req, PERMISSOES.obs_inserir), pode(req, PERMISSOES.obs_excluir),
		]);
		// Como o desktop, abrir as observações fica no log (ação 5); a tela pede só na abertura (registrar=1), não a cada recarga
		if (!offset && String(req.query.registrar) === '1') auditoria.logDesktop(req, '5', `OBSERVAÇÕES DO PRODUTO - Cód.: ${p.codigo}`);
		res.json({ data: data.map((o) => ({ ...o, data: dataIso(o.data), usuario: n(o.usuario) })), total: n(total), limite: LIMITE_OBS, pode_inserir: !!podeInserir, pode_excluir: !!podeExcluir });
	} catch (erro) {
		console.error('Observações do produto:', erro);
		res.status(500).json({ message: 'Erro ao consultar o histórico do produto.' });
	}
};

/** POST /produto/:id/observacoes — { observacao }: grava com a data, a hora e o usuário, como o botão Gravar do desktop. */
module.exports.incluirObservacao = async function (req, res) {
	if (!(await exigir(req, res, PERMISSOES.obs_inserir))) return;
	try {
		const p = await produtoDaRota(req, res);
		if (!p) return;
		const { texto, erro } = validarObservacao(req.body && req.body.observacao);
		if (erro) return res.status(422).json({ message: erro, problemas: [{ campo: 'observacao', mensagem: erro }] });
		const { data, hora } = agoraSp();
		const usuario = parseInt(req.userId, 10) || 0;
		const [codigo] = await publico.query(`INSERT INTO ${PRI()}.obs_prod (PRODUTO, DATA_CADASTRO, HORA_CADASTRO, USUARIO, OBSERVACAO) VALUES (:produto, :data, :hora, :usuario, :texto)`,
			{ replacements: { produto: p.codigo, data, hora, usuario, texto }, type: QueryTypes.INSERT });
		await auditoria.registrar(req, {
			tabela: 'obs_prod', entidade: 'Histórico do produto', registroId: p.codigo, acao: 'I', descricao: `${p.descricao} · observação ${codigo}`,
			depois: { observacao: texto, data, hora }, rotulos: ROTULOS_OBS,
		});
		res.status(201).json({ codigo, data, hora, usuario, observacao: texto, message: 'Observação gravada.' });
	} catch (erro) {
		console.error('Incluir observação do produto:', erro);
		res.status(500).json({ message: 'Não foi possível gravar a observação agora.' });
	}
};

/** DELETE /produto/:id/observacoes/:obs — exclui a observação do produto (qualquer uma, com 009.29, como o desktop). */
module.exports.excluirObservacao = async function (req, res) {
	if (!(await exigir(req, res, PERMISSOES.obs_excluir))) return;
	try {
		const p = await produtoDaRota(req, res);
		if (!p) return;
		const obs = Number(req.params.obs) || 0;
		const [antes] = await consultar(`SELECT CODIGO codigo, OBSERVACAO observacao, DATE_FORMAT(DATA_CADASTRO, '%Y-%m-%d') data, TIME_FORMAT(HORA_CADASTRO, '%H:%i:%s') hora, USUARIO usuario
			FROM ${PRI()}.obs_prod WHERE CODIGO = :obs AND PRODUTO = :produto`, { obs, produto: p.codigo });
		if (!antes) return res.status(404).json({ message: 'Observação não encontrada neste produto.' });
		await publico.query(`DELETE FROM ${PRI()}.obs_prod WHERE CODIGO = :obs AND PRODUTO = :produto`, { replacements: { obs, produto: p.codigo } });
		await auditoria.registrar(req, {
			tabela: 'obs_prod', entidade: 'Histórico do produto', registroId: p.codigo, acao: 'E', descricao: `${p.descricao} · observação ${obs}`,
			antes: { observacao: antes.observacao, data: antes.data, hora: antes.hora, usuario: antes.usuario }, rotulos: ROTULOS_OBS,
		});
		res.json({ message: 'Observação excluída.' });
	} catch (erro) {
		console.error('Excluir observação do produto:', erro);
		res.status(500).json({ message: 'Não foi possível excluir a observação agora.' });
	}
};

// ---------- Distribuição por unidade (009.26), como ppDistribuicaoPorUnidadeClick do desktop (PrecoEstqUnid.pas) ----------

const calculoEstoque = require('../../utils/produto_estoque_calculo');

/** Tabelas de preço ativas que o usuário vê (supervisor e acesso restrito: todas; os demais, as de tabprecos_vendedor). */
async function tabelasDoUsuario(req) {
	const todas = helper.ehSupervisor(req.supervisor) || !!req.restrito;
	return consultar(`SELECT tp.CODIGO codigo, TRIM(tp.DESCRICAO) nome, tp.PADRAO padrao FROM tab_precos tp WHERE tp.ATIVO = 'S'
		${todas ? '' : 'AND tp.CODIGO IN (SELECT tv.COD_TABELA FROM tabprecos_vendedor tv WHERE tv.VENDEDOR = :usuario)'}
		ORDER BY tp.PADRAO = 'S' DESC, tp.DESCRICAO, tp.CODIGO`, { usuario: Number(req.userId) || 0 });
}

/**
 * GET /produto/:id/unidades_distribuicao?tabela= — cada unidade do produto (principal e alternativas) com o fator, o
 * estoque atual convertido para ela (setores de estoque atual das empresas liberadas) e o preço da tabela escolhida
 * (padrão: a tabela padrão do usuário). O preço vem do serviço único de preços (precos.venda.precoNaUnidade).
 */
module.exports.unidadesDistribuicao = async function (req, res) {
	if (!(await exigir(req, res, PERMISSOES.unidades))) return;
	try {
		const p = await produtoDaRota(req, res);
		if (!p) return;
		const r = { produto: p.codigo };
		const [unidades, [estoque], tabelas, [prod], [par], empresa] = await Promise.all([
			consultar(`SELECT ITEM item, TRIM(SIGLA) sigla, TRIM(DESCRICAO) descricao, FATOR_QTDE fator_qtde, FATOR_VAL fator_val, PADR_ENT padr_ent, PADR_SAI padr_sai
				FROM unid_prod WHERE PRODUTO = :produto ORDER BY ITEM`, r),
			consultar(`SELECT COALESCE(SUM(${estoqueUnidades.sql.saldoBase('ps', 'ups')}), 0) estoque
				FROM ${PRI()}.prod_setor ps
				JOIN ${PRI()}.setores st ON st.CODIGO = ps.SETOR AND st.EST_ATUAL = 'X'
				LEFT JOIN unid_prod ups ON ups.CODIGO = ps.ID_UNID_PROD
				WHERE ps.PRODUTO = :produto AND IFNULL(ps.LIG_COD_REFERENCIA, 0) = 0${await filiais.condicao(req, 'st.FILIAL')}`, r),
			tabelasDoUsuario(req),
			consultar("SELECT IF(INDEXADO = 'S', 1, 0) indexado FROM cad_prod WHERE CODIGO = :produto", r),
			consultar(`SELECT INDICE indice FROM ${PRI()}.parametros LIMIT 1`).catch(() => [{}]),
			require('../../utils/parametros_cliente').empresaDoLogin(),
		]);
		const pedida = Number(req.query.tabela) || 0;
		const tabela = tabelas.find((t) => Number(t.codigo) === pedida) || tabelas.find((t) => t.padrao === 'S') || tabelas[0] || null;
		if (pedida && (!tabela || Number(tabela.codigo) !== pedida)) return res.status(404).json({ message: 'Tabela de preço não encontrada, inativa ou não liberada para você (Colaboradores > Tabelas de preço).' });
		const [linha] = tabela ? await consultar(`SELECT PRECO preco, PROMOCAO promocao, PROMOCIONAL_MARCADO promocionalMarcado, DATE_FORMAT(VALID_PROM, '%Y-%m-%d') validProm
			FROM prod_tabprecos WHERE PRODUTO = :produto AND TABELA = :tabela AND IFNULL(LIG_PROD_REFERENCIA, 0) = 0 LIMIT 1`, { ...r, tabela: tabela.codigo }) : [];
		const casas = empresa && n(empresa.DECIMAL_PROD_UNIT) > 0 ? n(empresa.DECIMAL_PROD_UNIT) : 2;
		const base = unidades.find((u) => Math.abs(n(u.fator_qtde || 1) - 1) < 1e-7) || unidades[0];
		const linhas = calculoEstoque.estoquePorUnidade(n(estoque && estoque.estoque), unidades).map((u) => ({
			item: n(u.item), sigla: u.sigla || '', descricao: u.descricao || '', fator_qtde: u.fator_qtde, fator_val: n(u.fator_val) || 1,
			entrada: u.padr_ent === 'S', saida: u.padr_sai === 'S', estoque: u.estoque,
			...servicoPrecos.venda.precoNaUnidade(linha || null, { indexado: !!(prod && n(prod.indexado)), indice: n(par && par.indice), fatorVal: n(u.fator_val) || 1, hoje: hoje(), casas }),
		}));
		res.json({
			produto: { codigo: helper.verificarCodificarPk(p.codigo), descricao: p.descricao },
			estoque_base: n(estoque && estoque.estoque), unidade_base: base ? base.sigla : '',
			tabela: tabela ? { codigo: n(tabela.codigo), nome: tabela.nome } : null,
			tabelas: tabelas.map((t) => ({ codigo: n(t.codigo), nome: t.nome, padrao: t.padrao === 'S' })),
			unidades: linhas,
		});
	} catch (erro) {
		console.error('Distribuição por unidade do produto:', erro);
		res.status(500).json({ message: 'Erro ao consultar a distribuição do produto por unidade.' });
	}
};

// ---------- Estoque de engenharia (estrutura, 009.08), como popEstoqueEngenhariaClick do desktop ----------

/**
 * GET /produto/:id/estrutura/estoque?setor= — componentes da estrutura (1º nível) com o estoque disponível (na unidade
 * base: a do componente na estrutura) e quantas unidades do produto cada um permite fazer; `possivel` = a menor. Estoque
 * das empresas liberadas: sem setor, a soma dos setores de estoque atual (EST_ATUAL = 'X'); ou o setor escolhido
 * (qualquer setor ativo, como o desktop, que consulta por setor).
 */
module.exports.estoqueEngenharia = async function (req, res) {
	if (!(await exigir(req, res, PERMISSOES.estrutura))) return;
	try {
		const p = await produtoDaRota(req, res);
		if (!p) return;
		const fFilial = await filiais.condicao(req, 'st.FILIAL');
		const setores = await consultar(`SELECT st.CODIGO codigo, TRIM(st.NOME) nome, st.FILIAL filial,
				TRIM(COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.RAZAO_SOCIAL)) empresa
			FROM ${PRI()}.setores st LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = st.FILIAL
			WHERE COALESCE(st.ATIVO, 'S') = 'S'${fFilial} ORDER BY st.FILIAL, st.NOME`);
		const setor = Number(req.query.setor) || 0;
		if (setor && !setores.some((s) => Number(s.codigo) === setor)) return res.status(404).json({ message: 'Setor não encontrado, inativo ou de uma empresa não liberada para você.' });
		const r = { produto: p.codigo, setor };
		const componentes = await consultar(`SELECT c.SEQ seq, c.SUBPRODUTO subproduto, TRIM(sp.DESCRICAO) descricao, COALESCE(sp.ATIVO, 'S') ativo,
				c.QUANTIDADE quantidade, COALESCE(c.PERDA, 0) perda, ${estoqueUnidades.sql.siglaBase('c.SUBPRODUTO')} unidade,
				(SELECT COALESCE(SUM(${estoqueUnidades.sql.saldoBase('ps', 'ups')}), 0)
				   FROM ${PRI()}.prod_setor ps
				   JOIN ${PRI()}.setores st ON st.CODIGO = ps.SETOR AND COALESCE(st.ATIVO, 'S') = 'S'
				   LEFT JOIN unid_prod ups ON ups.CODIGO = ps.ID_UNID_PROD
				  WHERE ps.PRODUTO = c.SUBPRODUTO AND IFNULL(ps.LIG_COD_REFERENCIA, 0) = 0${fFilial}${setor ? ' AND ps.SETOR = :setor' : " AND st.EST_ATUAL = 'X'"}) estoque
			FROM com_prod c LEFT JOIN cad_prod sp ON sp.CODIGO = c.SUBPRODUTO
			WHERE c.PRODUTO = :produto ORDER BY c.SEQ, c.CODIGO`, r);
		const calc = calculoEstoque.possivelProducao(componentes.map((c) => ({
			seq: n(c.seq), subproduto: helper.verificarCodificarPk(c.subproduto), descricao: c.descricao || null, ativo: c.ativo,
			unidade: c.unidade || '', quantidade: n(c.quantidade), perda: n(c.perda), estoque: n(c.estoque),
		})));
		const [un] = await consultar(`SELECT ${estoqueUnidades.sql.siglaBase(':produto')} sigla`, r);
		res.json({
			setor: setor || null,
			setores: setores.map((s) => ({ codigo: n(s.codigo), nome: s.nome || `Setor ${s.codigo}`, filial: n(s.filial), empresa: s.empresa || `Empresa ${s.filial}` })),
			unidade: (un && un.sigla) || '',
			componentes: calc.componentes, possivel: calc.possivel, limitante: calc.limitante,
		});
	} catch (erro) {
		console.error('Estoque de engenharia do produto:', erro);
		res.status(500).json({ message: 'Erro ao consultar o estoque de engenharia do produto.' });
	}
};

module.exports.interno = { validarObservacao, paraLatin1, COPIADOS, FILHAS };
module.exports.PERMISSOES = PERMISSOES;
