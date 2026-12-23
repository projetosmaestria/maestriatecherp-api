const fs = require('fs');
const formidable = require('formidable');
const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { emUso, referenciaBloqueada, PRINCIPAL } = require('../../utils/usos');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const { camposCompletos, colunasCompletas, permissaoDosCampos, unidadeEstoque, siglaUnidade, saldoNaUnidade, filtrosSetorEstoque } = require('./produto_filtros');
const colunasGrid = require('../../utils/colunas_grid');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const estoque = require('../../services/estoque/movimento');
const servicoPrecos = require('../../services/precos');
const vinculos = require('./produto_vinculos');
const estrutura = require('./produto_estrutura');
const precosProduto = require('./produto_precos');
const { TIPOS, nomeTipo } = require('../../utils/produto_tipos');
const fotos = require('./produto_fotos');
const loteCadastro = require('./produto_lote');
const { lerDias } = require('../../services/compras/tempo_compra');
// Campos que os módulos instalados acrescentam ao cadastro (só com a licença da empresa e as colunas na base)
const extensoes = require('../../utils/extensoes_produto');
// Módulos contratados (empresas_liberacao, como o ModuloBool do desktop): autores do produto só com a Editora
const modulosCliente = require('../../utils/modulos_cliente');
const { TIPOS_SPED } = require('../../services/sped_fiscal/tipo_item');
const editoraAtiva = () => modulosCliente.ativo('editora').catch(() => false);

/*
 * Cadastro de produtos (tela Produtos do SAX Web): listagem, consulta completa, inclusão, alteração e exclusão.
 * O produto, as unidades (unid_prod) e os preços (prod_tabprecos) são gravados na mesma transação.
 * A consulta GET /produto (usada por vendas, compras e financeiro) continua em controllers/compra/produto.js.
 */

// Cadastros > Colaboradores > Configurar Permissões > Cadastros > Produtos > 009 - Cadastro
const PERMISSAO = {
	novo: '009.02',
	alterar: '009.03',
	excluir: '009.04',
	foto: '009.09',
	custos: '009.11',
	precos: '009.22',
	// Aba "Custos/Preços" do cadastro do desktop: vale como a 009.22 para mudar preços, nível e desconto máximo
	precosGuia: '009.17',
};
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 009 - Cadastro';
const PRODUCAO = bancoEmpresa.banco('producao');
const SEM_DATA = '1899-12-30';

// Campos gravados pela tela: nome na API -> coluna, tipo e tamanho
const CAMPOS = {
	descricao: { coluna: 'DESCRICAO', tipo: 'texto', max: 150 },
	descr_reduz: { coluna: 'DESCR_REDUZ', tipo: 'texto', max: 60 },
	tipo: { coluna: 'TIPO', tipo: 'inteiro' },
	ativo: { coluna: 'ATIVO', tipo: 'sn', padrao: 'S' },
	grupo: { coluna: 'GRUPO', tipo: 'inteiro' },
	subgrupo: { coluna: 'SUBGRUPO', tipo: 'inteiro' },
	marca: { coluna: 'MARCA', tipo: 'inteiro' },
	categoria: { coluna: 'CATEGORIA', tipo: 'inteiro' },
	class_fiscal: { coluna: 'CLASS_FISCAL', tipo: 'inteiro' },
	num_fabricante: { coluna: 'NUM_FABRICANTE', tipo: 'texto', max: 80 },
	num_original: { coluna: 'NUM_ORIGINAL', tipo: 'texto', max: 80 },
	outro_cod: { coluna: 'OUTRO_COD', tipo: 'texto', max: 150 },
	produto_sem_gtin: { coluna: 'PRODUTO_SEM_GTIN', tipo: 'sn', padrao: 'N' },
	origem: { coluna: 'ORIGEM', tipo: 'texto', max: 1 },
	cest: { coluna: 'CEST', tipo: 'texto', max: 7 },
	cbenef: { coluna: 'CBENEF_PROD', tipo: 'texto', max: 10 },
	// Tipo do item no SPED Fiscal; vazio (nulo) = pelo tipo do produto
	tipo_item_sped: { coluna: 'TIPO_ITEM_SPED', tipo: 'opcao', opcoes: Object.fromEntries(Object.entries(TIPOS_SPED).map(([valor, t]) => [valor, t.nome])) },
	estoque_min: { coluna: 'ESTOQUE_MIN', tipo: 'decimal' },
	estoque_max: { coluna: 'ESTOQUE_MAX', tipo: 'decimal' },
	lote_economico: { coluna: 'LOTE_ECONOMICO', tipo: 'decimal' },
	// Dias necessários para a compra (data esperada das solicitações); vazio grava nulo (usa o do grupo), 0 = no mesmo dia
	tempo_compra_dias: { coluna: 'TEMPO_COMPRA_DIAS', tipo: 'dias' },
	// Movimenta M.P.T. (mercadoria em poder de terceiros); o produto novo começa pelo parâmetro MPT_PADRAO
	mov_saldo: { coluna: 'MOV_SALDO', tipo: 'sn', padrao: 'N' },
	contr_lote_serie: { coluna: 'CONTR_LOTE_SERIE', tipo: 'sn', padrao: 'N' },
	// Prazo de validade do lote em dias (o lote de montagem calcula a validade com ele); regras em produto_lote.js
	prazo_dias_lote_mont: { coluna: 'PRAZO_DIAS_LOTE_MONT', tipo: 'inteiro' },
	peso: { coluna: 'peso', tipo: 'decimal' },
	cm_cubico: { coluna: 'cm_cubico', tipo: 'decimal' },
	volumes: { coluna: 'VOLUMES', tipo: 'decimal' },
	garantia: { coluna: 'GARANTIA', tipo: 'inteiro' },
	msg_produto: { coluna: 'MSG_PRODUTO', tipo: 'texto', max: 255 },
	observacoes: { coluna: 'OBSERVACOES1', tipo: 'texto', max: 65000 },
	observacoes2: { coluna: 'OBSERVACOES2', tipo: 'texto', max: 65000 },
	observacoes3: { coluna: 'OBSERVACOES3', tipo: 'texto', max: 65000 },
	// "Informação" do desktop (blob gravado em latin1); vazia, recebe a descrição ao gravar
	aplicacao: { coluna: 'APLICACAO', tipo: 'blob', max: 65000 },
	// Nível de margem (sigla de uma letra do cadastro de níveis) e "Ativar desconto máximo?" da aba de preços
	nivel: { coluna: 'NIVEL', tipo: 'texto', max: 1 },
	usar_desc: { coluna: 'USAR_DESC', tipo: 'sn', padrao: 'N' },
	descricao_ecommerce: { coluna: 'DESCRICAO_ECOMMERCE', tipo: 'texto', max: 65000 },
	informacao_html: { coluna: 'INFORMACAO_HTML', tipo: 'texto', max: 65000 },
	url_video: { coluna: 'URL_VIDEO', tipo: 'texto', max: 2000 },
	// PCP da aba Engenharia > Estrutura do desktop: valor pago por unidade produzida (apontamento do PPCP) e local (nome do setor)
	valor_unidade_produzida: { coluna: 'VALOR_UNIDADE_PRODUZIDA', tipo: 'decimal', max: 9999.9999999 },
	local_produto: { coluna: 'LOCAL_PRODUTO', tipo: 'texto', max: 20 },
};

const ROTULOS = {
	descricao: 'Descrição', descr_reduz: 'Descrição reduzida', tipo: 'Tipo', ativo: 'Situação', grupo: 'Grupo', subgrupo: 'Subgrupo',
	marca: 'Marca', categoria: 'Categoria', class_fiscal: 'Classificação fiscal (NCM)', num_fabricante: 'Código de barras',
	num_original: 'Referência', outro_cod: 'Outro código', produto_sem_gtin: 'Sem GTIN na NF-e', origem: 'Origem', cest: 'CEST',
	cbenef: 'Código de benefício fiscal', tipo_item_sped: 'Tipo no SPED', estoque_min: 'Estoque mínimo', estoque_max: 'Estoque máximo', lote_economico: 'Lote econômico', tempo_compra_dias: 'Tempo de compra (dias)',
	mov_saldo: 'Movimenta M.P.T. (mercadoria em poder de terceiros)', contr_lote_serie: 'Controla lote/série', prazo_dias_lote_mont: 'Prazo de validade do lote (dias)', peso: 'Peso', cm_cubico: 'Volume (cm³)', volumes: 'Volumes',
	garantia: 'Garantia (meses)', msg_produto: 'Mensagem ao vender', observacoes: 'Observação 1', observacoes2: 'Observação 2', observacoes3: 'Observação 3',
	aplicacao: 'Informação', nivel: 'Nível', usar_desc: 'Ativar desconto máximo', descricao_ecommerce: 'Descrição para e-commerce',
	informacao_html: 'Informações (HTML)', url_video: 'Vídeo', unidades: 'Unidades', precos: 'Preços',
	beneficios: 'Benefício fiscal por empresa e CST', fornecedores: 'Fornecedores do produto', autores: 'Autores (comissão de direitos autorais)', especialidades: 'Especialidades',
	valor_unidade_produzida: 'Valor por unidade produzida (PCP)', local_produto: 'Local do produto (PCP)',
};
const LOG = { tabela: 'cad_prod', entidade: 'Produto', rotulos: ROTULOS };
// Rótulos do log com uma linha por componente da estrutura ("Estrutura: 123 - Parafuso") e os campos dos módulos instalados
const logCom = (...produtos) => ({ ...LOG, rotulos: { ...ROTULOS, ...extensoes.rotulos(), ...estrutura.interno.rotulosLog(...produtos.map((p) => (p && p.estrutura) || [])) } });
const rotuloDe = (nome) => ROTULOS[nome] || extensoes.rotulos()[nome] || nome;
// Campo do cadastro pelo nome (os dos módulos só chegam aqui depois de validados em montarProduto)
const campoDe = (nome) => CAMPOS[nome] || extensoes.todosCampos()[nome];

// Movimentos e cadastros que impedem a exclusão (o caminho é inativar)
const USOS = () => [
	{ nome: 'movimento(s) de estoque', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.mvto_produtos WHERE PRODUTO = :codigo` },
	{ nome: 'item(ns) de pedido/orçamento', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.pro_orca WHERE PRODUTO = :codigo` },
	{ nome: 'item(ns) de compra', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.pro_comp WHERE PRODUTO = :codigo` },
	{ nome: 'item(ns) de venda', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.venda_item WHERE ID_PRODUTO = :codigo` },
	{ nome: 'requisição(ões)', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.prod_requer WHERE PRODUTO = :codigo` },
	{ nome: 'movimentação(ões) interna(s)', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.prod_movint WHERE PRODUTO = :codigo` },
	{ nome: 'solicitação(ões) de compra', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.solic_compra WHERE PRODUTO = :codigo` },
	{ nome: 'balanço(s)/inventário(s)', sql: `SELECT (SELECT COUNT(*) FROM ${PRINCIPAL}.itens_balanco WHERE PRODUTO = :codigo) + (SELECT COUNT(*) FROM ${PRINCIPAL}.itens_inventario WHERE PRODUTO = :codigo) qtd` },
	{ nome: 'setor(es) com saldo', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.prod_setor WHERE PRODUTO = :codigo AND ESTOQUE <> 0` },
	// Só lote/série identificado: o lote vazio criado ao ligar o controle é apagado junto com o produto (produto_lote.js)
	{ nome: 'lote(s)/série(s)', sql: "SELECT COUNT(*) qtd FROM lotes_series WHERE PRODUTO = :codigo AND (LOTE <> '' OR SERIE <> '')" },
	{ nome: 'ordem(ns) de serviço', sql: 'SELECT COUNT(*) qtd FROM ordem_servico_item WHERE PRODUTO_ID = :codigo' },
	{ nome: 'produção(ões)', sql: `SELECT COUNT(*) qtd FROM ${PRODUCAO}.producoes WHERE PRODUTO = :codigo` },
	{ nome: 'grade(s)', sql: 'SELECT COUNT(*) qtd FROM itens_grade WHERE PRODUTO = :codigo' },
	{ nome: 'estrutura(s) de produção', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.estrutura_item_caracteristica WHERE SUBPRODUTO = :codigo` },
	// Como o desktop (UProdutoUtils.pas:4052): componente da estrutura de outro produto não é excluído
	{ nome: 'produto(s) que o usam como componente na estrutura', sql: 'SELECT COUNT(DISTINCT PRODUTO) qtd FROM com_prod WHERE SUBPRODUTO = :codigo' },
	{ nome: 'anúncio(s)/integração(ões) de marketplace', sql: 'SELECT (SELECT COUNT(*) FROM itens_anuncio WHERE LIG_ID_PRODUTO = :codigo) + (SELECT COUNT(*) FROM produto_plug4market_anuncio WHERE PRODUTO_ID = :codigo) + (SELECT COUNT(*) FROM produto_wapstore WHERE PRODUTO_ID = :codigo) qtd' },
];

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

/** Preços, nível e desconto máximo: a 009.17 (aba Custos/Preços do desktop) ou a 009.22 (Preços/promoções do produto). */
async function podeAlterarPrecos(userId) {
	return (await helper.verificarPermissao(PERMISSAO.precosGuia, userId)) || helper.verificarPermissao(PERMISSAO.precos, userId);
}

function semPermissaoPrecos(res, acao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação de uma destas funções no caminho:</b>`
			+ `<br><small>${CAMINHO_PERMISSAO} &gt; Marcar Acessar a guia Custos Preços (009.17)</small>`
			+ `<br><small>ou ${CAMINHO_PERMISSAO} &gt; Marcar Preços/promoções do produto (009.22)</small>`
	});
}

// Texto para os campos blob do desktop (gravados em latin1, como o SAX desktop)
const paraLatin1 = (valor) => Buffer.from(String(valor || '').replace(/[^\x00-\xFF]/g, '?'), 'latin1');

const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const consultar = (sql, replacements, transaction) => publico.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => publico.query(sql, { replacements, transaction });
const inserir = async (sql, replacements, transaction) => (await publico.query(sql, { replacements, transaction, type: QueryTypes.INSERT }))[0];
const numero = (valor) => {
	if (valor === null || valor === undefined || valor === '') return 0;
	// Aceita número ou texto no formato brasileiro (1.234,56)
	const txt = String(valor).trim();
	const n = typeof valor === 'number' ? valor : Number(txt.includes(',') ? txt.replace(/\./g, '').replace(',', '.') : txt);
	return Number.isFinite(n) ? n : NaN;
};
const texto = (valor) => (valor === null || valor === undefined ? '' : String(valor).trim());
const dataValida = (valor) => /^\d{4}-\d{2}-\d{2}$/.test(String(valor || '')) && String(valor) !== SEM_DATA && !String(valor).startsWith('0000');

// ---------- Leitura ----------

// setores: filtros de prod_setor de produto_filtros.filtrosSetorEstoque (setores ativos das empresas liberadas e dos
// setores do usuário). A coluna estoque é o estoque atual (só os setores "Estoque atual", como o desktop); estoque_total,
// a soma de todos, só entra com comTotal (coluna escolhida ou ordenação). unidade: a do estoque (saída, entrada ou
// base, ver produto_filtros.js), também usada na coluna Unid.
const SELECT_LISTA = (setores, unidade = 'saida', comTotal = false) => `
	SELECT p.CODIGO codigo, p.DESCRICAO descricao, p.DESCR_REDUZ descr_reduz, p.NUM_FABRICANTE num_fabricante,
		p.NUM_ORIGINAL num_original, p.TIPO tipo, p.ATIVO ativo, p.GRADE grade, p.GRUPO grupo, p.SUBGRUPO subgrupo,
		IF(p.DESTACAR_GRID = 'S', 'S', 'N') destacar_grid,
		g.NOME grupo_nome, s.DESCRICAO subgrupo_nome, m.DESCRICAO marca_nome, c.DESCRICAO categoria_nome,
		${siglaUnidade(unidade)} unidade,
		(SELECT t.PRECO FROM prod_tabprecos t JOIN tab_precos tp ON tp.CODIGO = t.TABELA AND tp.PADRAO = 'S' WHERE t.PRODUTO = p.CODIGO AND t.LIG_PROD_REFERENCIA = 0 LIMIT 1) preco,
		${saldoNaUnidade(unidade, setores.atual)} estoque${comTotal ? `,
		${saldoNaUnidade(unidade, setores.todos)} estoque_total` : ''}
	FROM cad_prod p
	LEFT JOIN cad_pgru g ON g.CODIGO = p.GRUPO
	LEFT JOIN subgrupos s ON s.COD_GRUPO = p.GRUPO AND s.CODIGO = p.SUBGRUPO
	LEFT JOIN cad_pmar m ON m.CODIGO = p.MARCA AND p.MARCA <> 0
	LEFT JOIN cad_categ c ON c.CODIGO = p.CATEGORIA AND p.CATEGORIA <> 0`;

const ORDENACOES = {
	codigo: 'p.CODIGO', descricao: 'TRIM(p.DESCRICAO)', num_fabricante: 'p.NUM_FABRICANTE', grupo_nome: 'g.NOME', marca_nome: 'm.DESCRICAO',
	unidade: 'unidade', preco: 'preco', estoque: 'estoque', estoque_total: 'estoque_total', ativo: 'p.ATIVO',
};

function filtrosLista(q) {
	const where = [];
	const repl = {};
	const busca = texto(q.texto);
	// Código seguido de caractere especial ("1773*", "1773.", "1773#") = exatamente aquele produto
	// (mesma regra de helper.tratarBuscaTextoOuCodigo; só com números antes, para não pegar descrições como 3/8")
	const exato = /^(\d+)\s*[^a-zA-Z0-9\s]$/.exec(busca);
	if (exato) {
		where.push('p.CODIGO = :codigo_exato');
		repl.codigo_exato = Number(helper.verificarDecodificarPk(exato[1]));
	} else if (busca) {
		// Cada palavra precisa aparecer em algum campo (descrição, códigos, referências do produto ou marca)
		busca.replace(/"/g, '').split(/\s+/).filter(Boolean).slice(0, 8).forEach((palavra, i) => {
			repl['t' + i] = `%${palavra}%`;
			const porCodigo = /^\d+$/.test(palavra) ? ` OR p.CODIGO = :c${i}` : '';
			if (porCodigo) repl['c' + i] = Number(helper.verificarDecodificarPk(palavra));
			where.push(`(p.DESCRICAO LIKE :t${i} OR p.DESCR_REDUZ LIKE :t${i} OR p.NUM_FABRICANTE LIKE :t${i} OR p.NUM_ORIGINAL LIKE :t${i} OR p.OUTRO_COD LIKE :t${i} OR m.DESCRICAO LIKE :t${i}
				OR EXISTS (SELECT 1 FROM cad_prod_referencia pr WHERE pr.LIG_COD_PRODUTO = p.CODIGO AND pr.REFERENCIA LIKE :t${i})${porCodigo})`);
		});
	}
	if (['S', 'N'].includes(q.ativo)) { where.push('p.ATIVO = :ativo'); repl.ativo = q.ativo; }
	for (const campo of ['grupo', 'marca', 'categoria']) {
		if (q[campo] !== undefined && q[campo] !== '') { where.push(`p.${campo.toUpperCase()} = :${campo}`); repl[campo] = Number(q[campo]) || 0; }
	}
	if (q.subgrupo !== undefined && q.subgrupo !== '') { where.push('p.SUBGRUPO = :subgrupo'); repl.subgrupo = Number(q.subgrupo) || 0; }
	if (q.tipo !== undefined && q.tipo !== '') { where.push('p.TIPO = :tipo'); repl.tipo = Number(q.tipo) || 0; }
	if (q.grade === 'S') where.push('p.GRADE <> 0');
	if (q.grade === 'N') where.push('p.GRADE = 0');
	return { sqlWhere: where.length ? ' WHERE ' + where.join(' AND ') : '', repl };
}

module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		const unidade = unidadeEstoque(q.unidade);
		let { sqlWhere, repl } = filtrosLista(q);
		const setores = await filtrosSetorEstoque(req);

		// Filtros avançados (condições montadas pelo usuário, validadas pelo catálogo de campos)
		if (q.avancado) {
			try {
				const avancado = compilar(q.avancado, await camposCompletos(unidade, setores), { permitido: await permissaoDosCampos(req) });
				if (avancado.sql) {
					sqlWhere += (sqlWhere ? ' AND ' : ' WHERE ') + avancado.sql;
					Object.assign(repl, avancado.repl);
				}
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}

		// Colunas escolhidas pelo usuário na grid: só as do catálogo; as que não estão no SELECT base entram como col_<chave>
		const COLUNAS = await colunasCompletas();
		const colunas = q.colunas ? colunasGrid.colunasValidas(COLUNAS, q.colunas, await permissaoDosCampos(req)) : [];

		let order = 'TRIM(p.DESCRICAO) ASC, p.CODIGO ASC';
		let comTotal = colunas.includes('estoque_total');
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			if (pedida && pedida.campo === 'estoque_total') comTotal = true;
			const expressao = pedida && (ORDENACOES[pedida.campo] || colunasGrid.ordemDa(COLUNAS, colunas, pedida.campo));
			if (expressao) {
				const direcao = String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
				order = `${expressao} ${direcao}, p.CODIGO ASC`;
			}
		} catch (e) { /* ordem inválida: usa a padrão */ }

		let limite = '';
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		if (limit > 0) {
			limite = ' LIMIT :limit OFFSET :offset';
			repl.limit = limit;
			repl.offset = Math.max(parseInt(q.offset, 10) || 0, 0);
		}

		const [{ total }] = await consultar(`SELECT COUNT(*) total FROM cad_prod p LEFT JOIN cad_pmar m ON m.CODIGO = p.MARCA AND p.MARCA <> 0${sqlWhere}`, repl);
		// Contagem prévia do painel de filtros avançados
		if (q.somente_total === '1') return res.json({ total });
		const select = SELECT_LISTA(setores, unidade, comTotal).replace('\n\tFROM cad_prod p', `${colunasGrid.selectExtra(COLUNAS, colunas)}\n\tFROM cad_prod p`);
		const data = await consultar(`${select}${sqlWhere} ORDER BY ${order}${limite}`, repl);
		res.json({ total, data });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

async function lerProduto(codigo, transaction) {
	const extras = extensoes.campos(await extensoes.ativos());
	const colunas = Object.entries({ ...CAMPOS, ...extras }).map(([nome, c]) => `p.\`${c.coluna}\` \`${nome}\``).join(', ');
	const [produto] = await consultar(`
		SELECT p.CODIGO codigo, p.GRADE grade, ${colunas}, p.DATA_CADASTRO data_cadastro, p.DATA_RECAD data_recad,
			p.ULT_CUSTO ult_custo, p.CUSTO_MEDIO custo_medio, p.ULT_COMPRA ult_compra,
			g.NOME grupo_nome, s.DESCRICAO subgrupo_nome, s.ID subgrupo_id, m.DESCRICAO marca_nome, c.DESCRICAO categoria_nome,
			cf.NCM ncm, cf.DESCRICAO class_fiscal_descricao, gr.DESCRICAO grade_descricao
		FROM cad_prod p
		LEFT JOIN cad_pgru g ON g.CODIGO = p.GRUPO
		LEFT JOIN subgrupos s ON s.COD_GRUPO = p.GRUPO AND s.CODIGO = p.SUBGRUPO
		LEFT JOIN cad_pmar m ON m.CODIGO = p.MARCA AND p.MARCA <> 0
		LEFT JOIN cad_categ c ON c.CODIGO = p.CATEGORIA AND p.CATEGORIA <> 0
		LEFT JOIN class_fiscal cf ON cf.CODIGO = p.CLASS_FISCAL
		LEFT JOIN grades gr ON gr.CODIGO = p.GRADE AND p.GRADE <> 0
		WHERE p.CODIGO = :codigo`, { codigo }, transaction);
	if (!produto) return null;
	extensoes.aplicarPadroes(produto, extras);

	if (produto.cest === '0') produto.cest = '';
	for (const campo of ['observacoes', 'observacoes2', 'observacoes3', 'aplicacao', 'descricao_ecommerce', 'informacao_html']) {
		if (Buffer.isBuffer(produto[campo])) produto[campo] = produto[campo].toString('latin1');
	}
	produto.unidades = await consultar(`
		SELECT u.CODIGO codigo, u.ITEM item, u.CODUNID codunid, u.SIGLA sigla, u.DESCRICAO descricao, u.FRACIONAVEL fracionavel,
			u.FATOR_QTDE fator_qtde, u.FATOR_VAL fator_val, u.PADR_ENT padr_ent, u.PADR_SAI padr_sai, u.CODIGO_BARRAS codigo_barras,
			u.SIGLA_UNIDADE_TRIBUTARIA sigla_unidade_tributaria, u.CONVERSAO_UNIDADE_TRIBUTARIA conversao_unidade_tributaria
		FROM unid_prod u WHERE u.PRODUTO = :codigo ORDER BY u.ITEM`, { codigo }, transaction);
	// Todas as tabelas ativas, com o preço do produto quando houver
	produto.precos = await consultar(`
		SELECT tp.CODIGO tabela, tp.DESCRICAO tabela_nome, tp.PADRAO padrao, t.CODIGO codigo, t.PRECO preco, t.PROMOCAO promocao,
			t.VALID_PROM valid_prom, t.PRECO_MINIMO preco_minimo, t.LBV lbv, t.LBC lbc, t.DATA_ULTIMA_ATUALIZACAO atualizado_em,
			t.PROMOCIONAL_MARCADO promocional, t.AJUSTE_PELO_CUSTO_MEDIO ajuste_custo, t.PERC_MARGEM_ADICIONAL_VENDA margem_adicional
		FROM tab_precos tp
		LEFT JOIN prod_tabprecos t ON t.TABELA = tp.CODIGO AND t.PRODUTO = :codigo AND t.LIG_PROD_REFERENCIA = 0
		WHERE tp.ATIVO = 'S' OR t.CODIGO IS NOT NULL
		ORDER BY tp.PADRAO = 'S' DESC, tp.DESCRICAO`, { codigo }, transaction);
	produto.precos.forEach((p) => { if (!dataValida(p.valid_prom)) p.valid_prom = null; });
	// Descontos máximos por unidade (para o histórico mostrar a mudança)
	const descontos = await consultar(`SELECT d.TABELA tabela, TRIM(u.SIGLA) sigla, d.PERC perc FROM descmax_prod d
		LEFT JOIN unid_prod u ON u.PRODUTO = d.PRODUTO AND u.ITEM = d.UNIDADE
		WHERE d.PRODUTO = :codigo AND d.LIG_COD_REFERENCIA = 0 AND d.PERC > 0 ORDER BY d.TABELA, d.UNIDADE`, { codigo }, transaction);
	produto.precos.forEach((p) => {
		const lista = descontos.filter((d) => Number(d.tabela) === Number(p.tabela));
		p.descontos = lista.map((d) => `${d.sigla || '?'} ${Number(d.perc).toFixed(2).replace('.', ',')}%`).join(', ');
	});
	produto.nivel = texto(produto.nivel);
	produto.beneficios = await vinculos.lerBeneficios(codigo, transaction);
	produto.fornecedores = await vinculos.lerFornecedores(codigo, transaction);
	produto.autores = await vinculos.lerAutores(codigo, transaction);
	produto.especialidades = await vinculos.lerEspecialidades(codigo, transaction);
	produto.estrutura = await estrutura.interno.lerEstrutura(codigo, transaction);
	return produto;
}

module.exports.read = async function (req, res) {
	try {
		// Produto novo: só as tabelas de preço ativas, para a tela montar os campos de preço
		// Junto: regras dos parâmetros (nível, M.P.T., casas, rótulos), empresas da grade de benefício e se pode mudar preços
		const [regras, empresas, podePrecos, setores, editora] = await Promise.all([vinculos.regras(), vinculos.empresas(), podeAlterarPrecos(req.userId), estrutura.interno.setoresAtivos(), editoraAtiva()]);
		// editora: módulo Editora contratado (a tela mostra e grava os autores e as especialidades do produto)
		const extras = { regras, empresas, pode_precos: !!podePrecos, setores, editora };
		if (req.params.id === 'novo') {
			const precos = await consultar("SELECT CODIGO tabela, DESCRICAO tabela_nome, PADRAO padrao FROM tab_precos WHERE ATIVO = 'S' ORDER BY PADRAO = 'S' DESC, DESCRICAO");
			return res.json({ precos, ...extras, lote_controle: await loteCadastro.resumo(req, 0), fotos_situacao: fotos.situacao(await fotos.configuracao()) });
		}
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const produto = await lerProduto(codigo);
		if (!produto) return res.status(404).json({ message: 'Produto não encontrado.' });
		Object.assign(produto, extras);
		produto.cests = (await vinculos.cestsDoNcm(produto.class_fiscal)).lista;

		// Custos só para quem pode vê-los
		if (!await helper.verificarPermissao(PERMISSAO.custos, req.userId)) {
			produto.ult_custo = null;
			produto.custo_medio = null;
			produto.precos.forEach((p) => { p.lbv = null; p.lbc = null; });
			produto.fornecedores.forEach((f) => { f.ult_custo = null; });
			estrutura.interno.ocultarCustos(produto.estrutura);
			produto.custos_ocultos = true;
		}
		produto.estrutura_totais = estrutura.interno.totais(produto.estrutura);
		if (produto.custos_ocultos) Object.assign(produto.estrutura_totais, { custo_medio: null, ult_custo: null });
		// Onde é usado: quantos produtos têm este como componente na estrutura
		const [usadoEm] = await consultar('SELECT COUNT(DISTINCT PRODUTO) qtd FROM com_prod WHERE SUBPRODUTO = :codigo', { codigo });
		produto.usado_em = Number(usadoEm && usadoEm.qtd) || 0;
		// Roteiro padrão do PPCP (só consulta; alterado em PPCP > Roteiros)
		produto.roteiro_padrao = await consultar('SELECT ROTEIRO_PADRAO r FROM cad_prod WHERE CODIGO = :codigo', { codigo }).then((l) => (l[0] && Number(l[0].r)) || null).catch(() => null);
		// Saldo só dos setores das empresas liberadas para o usuário (Colaboradores > Liberação de filial)
		produto.estoque = await consultar(`
			SELECT e.SETOR setor, st.NOME setor_nome, e.ESTOQUE estoque
			FROM ${PRINCIPAL}.prod_setor e LEFT JOIN ${PRINCIPAL}.setores st ON st.CODIGO = e.SETOR
			WHERE e.PRODUTO = :codigo AND e.ESTOQUE <> 0${await filiais.condicao(req, 'st.FILIAL')} ORDER BY st.NOME`, { codigo }).catch(() => []);
		produto.fotos = await listarFotos(codigo);
		// Onde as fotos ficam (parâmetro GRAVAR_FOTO) e o aviso quando o SAX desktop não vai enxergá-las
		produto.fotos_situacao = fotos.situacao(await fotos.configuracao());
		produto.usos = await emUso(USOS(), { codigo });
		// Controle de lote/série: se a marca pode mudar e os lotes com saldo (dos setores das empresas liberadas)
		produto.lote_controle = await loteCadastro.resumo(req, codigo);
		res.json(produto);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

/** GET /produto/cadastro/cest/:classFiscal — CEST do NCM da classificação fiscal (lista do campo CEST). */
module.exports.cests = async function (req, res) {
	try {
		res.json(await vinculos.cestsDoNcm(Number(req.params.classFiscal) || 0));
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

// ---------- Validação ----------

async function existe(sql, replacements, transaction) {
	const [linha] = await consultar(sql, replacements, transaction);
	return !!linha;
}

/**
 * Monta as colunas do produto a partir do corpo, listando todos os problemas (422).
 * Na alteração, campo que não veio no corpo mantém o valor gravado (atual).
 * `regras`: parâmetros do cadastro (produto_vinculos.regras). Confirmações pedidas ao usuário (409) vêm em
 * `confirmar` ({ chave, mensagem }) e são aceitas com `confirmar_<chave>: true` no corpo.
 */
async function montarProduto(body, atual = null, transaction, regras = null) {
	const codigoAtual = atual ? atual.codigo : 0;
	const dados = {};
	const problemas = [];
	let confirmar = null;
	// Módulos instalados ativos na empresa: os campos deles entram na mesma leitura, validação, gravação e log
	const modulos = await extensoes.ativos();
	for (const [nome, c] of Object.entries({ ...CAMPOS, ...extensoes.campos(modulos) })) {
		const valor = body[nome] === undefined && atual ? atual[nome] : body[nome];
		if (c.tipo === 'texto' || c.tipo === 'blob') {
			let v = texto(valor);
			if (v.length > c.max) problemas.push(`${rotuloDe(nome)}: até ${c.max} caracteres`);
			dados[nome] = v;
		} else if (c.tipo === 'opcao') {
			dados[nome] = texto(valor) || null;
			if (dados[nome] && !c.opcoes[dados[nome]]) problemas.push(`${rotuloDe(nome)}: opção inválida`);
		} else if (c.tipo === 'sn') {
			dados[nome] = ['S', 'N'].includes(valor) ? valor : c.padrao;
		} else if (c.tipo === 'dias') {
			const r = lerDias(valor, rotuloDe(nome));
			if (r.erro) problemas.push(r.erro);
			dados[nome] = r.valor;
		} else {
			const n = numero(valor);
			if (Number.isNaN(n) || n < 0) problemas.push(`${rotuloDe(nome)}: valor inválido`);
			dados[nome] = c.tipo === 'inteiro' ? Math.trunc(n || 0) : (n || 0);
		}
	}
	if (!dados.descricao) problemas.push('Informe a descrição');
	// Tipo: posição na lista do desktop (0 a 11)
	const tipoInformado = !((body.tipo === undefined && !atual) || body.tipo === '' || body.tipo === null);
	if (!tipoInformado || !Number.isInteger(numero(body.tipo === undefined ? dados.tipo : body.tipo)) || TIPOS[dados.tipo] === undefined) problemas.push('Informe o tipo do produto');
	// "Informação": vazia recebe a descrição (CadProdutos.pas, ao sair da descrição)
	if (!dados.aplicacao) dados.aplicacao = dados.descricao;
	// Nível: obrigatório como no desktop, entre os níveis ativos (o gravado continua valendo se o nível foi inativado)
	if (regras && (body.nivel !== undefined || !atual)) {
		dados.nivel = dados.nivel.toUpperCase();
		const ativos = regras.niveis.filter((n) => n.ativo === 'S').map((n) => n.sigla);
		const valido = ativos.includes(dados.nivel) || (atual && dados.nivel && dados.nivel === texto(atual.nivel).toUpperCase());
		if (regras.niveis.length && !dados.nivel) problemas.push('Informe o nível do produto');
		else if (dados.nivel && !valido) problemas.push(`Nível ${dados.nivel}: não é um nível ativo (Produtos > Níveis)`);
	}
	if (!dados.grupo) problemas.push('Informe o grupo');
	else if (!await existe('SELECT 1 FROM cad_pgru WHERE CODIGO = :grupo', dados, transaction)) problemas.push(`Grupo ${dados.grupo} não encontrado`);
	if (dados.subgrupo && !await existe('SELECT 1 FROM subgrupos WHERE COD_GRUPO = :grupo AND CODIGO = :subgrupo', dados, transaction)) problemas.push(`O subgrupo ${dados.subgrupo} não pertence ao grupo informado`);
	if (dados.marca && !await existe('SELECT 1 FROM cad_pmar WHERE CODIGO = :marca', dados, transaction)) problemas.push(`Marca ${dados.marca} não encontrada`);
	if (dados.categoria && !await existe('SELECT 1 FROM cad_categ WHERE CODIGO = :categoria', dados, transaction)) problemas.push(`Categoria ${dados.categoria} não encontrada`);
	if (!dados.class_fiscal) problemas.push('Informe a classificação fiscal (NCM)');
	else if (!await existe('SELECT 1 FROM class_fiscal WHERE CODIGO = :class_fiscal', dados, transaction)) problemas.push(`Classificação fiscal ${dados.class_fiscal} não encontrada`);
	if (!/^[0-8]$/.test(dados.origem || '0')) problemas.push('Origem: informe um código de 0 a 8');
	if (!dados.origem) dados.origem = '0';
	// O desktop grava '0' para "sem CEST"
	if (dados.cest === '0') dados.cest = '';
	if (dados.cest && !/^\d{7}$/.test(dados.cest)) problemas.push('CEST: informe os 7 dígitos');
	else await vinculos.conferirCest(dados, atual, problemas, transaction);
	if (!dados.cest) dados.cest = '0';
	if (dados.estoque_max && dados.estoque_min > dados.estoque_max) problemas.push('O estoque mínimo é maior que o máximo');
	if (dados.valor_unidade_produzida > CAMPOS.valor_unidade_produzida.max) problemas.push(`${ROTULOS.valor_unidade_produzida}: até 9.999,9999999`);
	// Local do produto (PCP): o nome de um setor ativo, como a lista do desktop; o gravado continua valendo
	if (dados.local_produto && (!atual || texto(atual.local_produto) !== dados.local_produto)
		&& !await existe(`SELECT 1 FROM ${PRINCIPAL}.setores WHERE ATIVO = 'S' AND TRIM(NOME) = :local_produto`, dados, transaction)) {
		problemas.push(`${ROTULOS.local_produto}: escolha um setor ativo da lista`);
	}

	// GTIN: com INSERIR_COD_BARRAS_XML da empresa, o código de barras novo ou alterado precisa ser um GTIN válido
	const barrasMudou = !atual || texto(atual.num_fabricante) !== dados.num_fabricante;
	if (regras && regras.validar_gtin && dados.num_fabricante && barrasMudou && !vinculos.gtinValido(dados.num_fabricante)) {
		problemas.push(`O código de barras ${dados.num_fabricante} não é um GTIN válido (8, 12, 13 ou 14 dígitos com o dígito verificador certo). Ele vai para a NF-e desta empresa`);
	}

	// Código de barras + referência iguais aos de outro produto: bloqueia o produto novo (CadProdutos.pas)
	if (!codigoAtual && dados.num_fabricante && dados.num_original) {
		const [par] = await consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM cad_prod
			WHERE UPPER(TRIM(NUM_FABRICANTE)) = UPPER(:num) AND UPPER(TRIM(NUM_ORIGINAL)) = UPPER(:ref) LIMIT 1`, { num: dados.num_fabricante, ref: dados.num_original }, transaction);
		if (par) problemas.push(`Já existe um produto com este código de barras e esta ${(regras && regras.rotulo_identificacao_1 || 'referência').toLowerCase()}: ${par.codigo} - ${par.descricao}`);
	}

	// Código de barras: os repetidos que já existem ficam; não se grava um novo igual
	if (dados.num_fabricante) {
		const repl = { num: dados.num_fabricante, codigo: codigoAtual || 0 };
		const [outro] = await consultar('SELECT CODIGO codigo, DESCRICAO descricao FROM cad_prod WHERE NUM_FABRICANTE = :num AND CODIGO <> :codigo LIMIT 1', repl, transaction);
		const [antigo] = codigoAtual ? await consultar('SELECT NUM_FABRICANTE num FROM cad_prod WHERE CODIGO = :codigo', repl, transaction) : [null];
		if (outro && (!antigo || antigo.num !== dados.num_fabricante)) {
			// Parâmetro do sistema CODIGO_BARRA_REPETIDO: com "Sim" (como no desktop) o usuário confirma e grava
			const [param] = await consultar(`SELECT CODIGO_BARRA_REPETIDO r FROM ${PRINCIPAL}.parametros LIMIT 1`, {}, transaction);
			const permite = param && String(param.r || '').toUpperCase() === 'S';
			if (!permite) problemas.push(`O código de barras ${dados.num_fabricante} já é usado no produto ${outro.codigo} - ${outro.descricao}`);
			else if (body.confirmar_codigo_barras !== true) confirmar = { chave: 'codigo_barras', titulo: 'Código de barras repetido', mensagem: `Já existe um produto cadastrado com este código de barras (${outro.codigo} - ${String(outro.descricao || '').trim()}). Deseja prosseguir com a gravação?` };
		}
	}

	// Referência (Identificação 1) repetida no produto novo: o desktop pergunta se grava assim mesmo (só quando ela tem números)
	if (!codigoAtual && !confirmar && /\d/.test(dados.num_original) && body.confirmar_referencia !== true) {
		const [outro] = await consultar('SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM cad_prod WHERE UPPER(TRIM(NUM_ORIGINAL)) = UPPER(:ref) LIMIT 1', { ref: dados.num_original }, transaction);
		const rotulo = (regras && regras.rotulo_identificacao_1) || 'Referência';
		if (outro) confirmar = { chave: 'referencia', titulo: `${rotulo} repetida`, mensagem: `Já existe um produto cadastrado com esta ${rotulo.toLowerCase()} (${outro.codigo} - ${outro.descricao}). Deseja prosseguir com a gravação?` };
	}
	extensoes.conferir(modulos, dados, problemas, atual);
	return { dados, problemas, confirmar, modulos };
}

/**
 * Unidade base (CadProdutos.pas, "Fatores"): exatamente uma unidade com fator de valor e fator de quantidade iguais
 * a 1. Conferida ao gravar as unidades.
 */
function conferirUnidadeBase(unidades, problemas) {
	if (!unidades.length) return;
	const base = unidades.filter((u) => Number(u.fator_val) === 1 && Number(u.fator_qtde) === 1);
	if (base.length === 1) return;
	problemas.push(base.length
		? `Só uma unidade de medida pode ter fator de valor e quantidade iguais a 1 (unidade base); hoje são ${base.length}: ${base.map((u) => u.sigla).join(', ')}`
		: 'Uma unidade de medida precisa ter fator de valor e quantidade iguais a 1 (a unidade base do produto)');
}

/**
 * Parâmetro do sistema CONTR_LOTE_SERIE: quando o controle é por série ('S' ou 'A'), o produto que controla
 * lote/série só pode ter uma unidade de medida e ela não pode ser fracionável (regra do desktop, CadProdutos.pas).
 */
async function conferirSerie(dados, unidades, problemas) {
	if (dados.contr_lote_serie !== 'S' || !unidades.length) return;
	const [param] = await consultar(`SELECT CONTR_LOTE_SERIE c FROM ${PRINCIPAL}.parametros LIMIT 1`);
	if (!param || String(param.c || 'L').toUpperCase() === 'L') return;
	if (unidades.length > 1) problemas.push('Um produto com controle de série não pode ter mais de uma unidade de medida');
	else if (unidades[0].fracionavel === 'S') problemas.push('Um produto com controle de série não pode ter unidade de medida fracionável');
}

/** Unidades do produto: ao menos uma, uma única padrão de entrada e uma de saída. */
async function montarUnidades(lista, problemas, transaction) {
	const unidades = [];
	if (!Array.isArray(lista) || !lista.length) {
		problemas.push('Informe ao menos uma unidade de medida');
		return unidades;
	}
	for (const [i, u] of lista.entries()) {
		const linha = `Unidade ${i + 1}`;
		const codunid = Number(u.codunid) || 0;
		const [cadastro] = codunid ? await consultar('SELECT CODIGO codigo, SIGLA sigla, DESCRICAO descricao, SIGLA_UNIDADE_TRIBUTARIA sigla_trib FROM cad_unid WHERE CODIGO = :codunid', { codunid }, transaction) : [];
		if (!cadastro) { problemas.push(`${linha}: escolha a unidade de medida`); continue; }
		const fatorQtde = numero(u.fator_qtde === undefined ? 1 : u.fator_qtde);
		const fatorVal = numero(u.fator_val === undefined ? 1 : u.fator_val);
		const conversao = numero(u.conversao_unidade_tributaria);
		if (!(fatorQtde > 0)) problemas.push(`${linha} (${cadastro.sigla}): a quantidade deve ser maior que zero`);
		if (!(fatorVal > 0)) problemas.push(`${linha} (${cadastro.sigla}): o fator de valor deve ser maior que zero`);
		if (Number.isNaN(conversao) || conversao < 0) problemas.push(`${linha} (${cadastro.sigla}): conversão tributária inválida`);
		const barras = texto(u.codigo_barras);
		if (barras.length > 20) problemas.push(`${linha} (${cadastro.sigla}): código de barras com até 20 caracteres`);
		unidades.push({
			codigo: Number(u.codigo) || 0,
			codunid,
			sigla: cadastro.sigla.trim(),
			descricao: String(cadastro.descricao || '').trim().slice(0, 50),
			fracionavel: u.fracionavel === 'N' ? 'N' : 'S',
			fator_qtde: fatorQtde,
			fator_val: fatorVal,
			padr_ent: u.padr_ent === 'S' ? 'S' : 'N',
			padr_sai: u.padr_sai === 'S' ? 'S' : 'N',
			codigo_barras: barras || null,
			sigla_unidade_tributaria: texto(u.sigla_unidade_tributaria).slice(0, 10),
			conversao_unidade_tributaria: conversao || 0,
		});
	}
	if (unidades.length && unidades.filter((u) => u.padr_ent === 'S').length !== 1) problemas.push('Marque uma (e só uma) unidade padrão de entrada');
	if (unidades.length && unidades.filter((u) => u.padr_sai === 'S').length !== 1) problemas.push('Marque uma (e só uma) unidade padrão de saída');
	const repetidas = unidades.map((u) => u.codunid).filter((c, i, todas) => todas.indexOf(c) !== i);
	if (repetidas.length) problemas.push('A mesma unidade de medida foi incluída mais de uma vez');
	return unidades;
}

function montarPrecos(lista, problemas) {
	if (!Array.isArray(lista)) return null;
	return lista.map((p) => {
		const preco = numero(p.preco);
		const promocao = numero(p.promocao);
		const nome = texto(p.tabela_nome) || `Tabela ${p.tabela}`;
		if (Number.isNaN(preco) || preco < 0) problemas.push(`${nome}: preço inválido`);
		if (Number.isNaN(promocao) || promocao < 0) problemas.push(`${nome}: preço promocional inválido`);
		// Como o desktop, a promoção sem validade vale por tempo indeterminado (VALID_PROM vazia); "promocional" liga ou
		// desliga a promoção (PROMOCIONAL_MARCADO, sem o que as vendas não a aplicam)
		const promocional = p.promocional === undefined ? (promocao > 0 ? true : undefined) : (p.promocional === true || String(p.promocional).toUpperCase() === 'S');
		return { tabela: Number(p.tabela) || 0, preco: preco || 0, promocao: promocao || 0, valid_prom: promocao > 0 && dataValida(p.valid_prom) ? p.valid_prom : SEM_DATA, promocional, nome };
	});
}

// ---------- Gravação ----------

const resumoUnidades = (lista) => (lista || []).map((u) => `${String(u.sigla).trim()} x${Number(u.fator_qtde)}${u.padr_ent === 'S' ? ' (entrada)' : ''}${u.padr_sai === 'S' ? ' (saída)' : ''}`).join('; ');
const REGRA_CUSTO = { LUCRO_BRUTO: 'mantém o preço', PRECO_VENDA: 'mantém o lucro' };
const resumoPrecos = (lista) => (lista || []).filter((p) => p.codigo || p.preco).map((p) => {
	const promo = Number(p.promocao) > 0 ? ` (promoção ${Number(p.promocao).toFixed(2)} ${p.valid_prom ? `até ${p.valid_prom}` : 'sem prazo'}${p.promocional === 'N' ? ', desligada' : ''})` : '';
	const margem = Number(p.margem_adicional) > 0 ? `, margem adicional ${Number(p.margem_adicional).toFixed(2)}%` : '';
	const regra = REGRA_CUSTO[p.ajuste_custo] ? `, custo médio: ${REGRA_CUSTO[p.ajuste_custo]}` : '';
	const desc = p.descontos ? `, desconto máximo ${p.descontos}` : '';
	return `${String(p.tabela_nome || p.nome).trim()}: ${Number(p.preco || 0).toFixed(2)}${promo}${margem}${regra}${desc}`;
}).join('; ');

function paraLog(produto) {
	if (!produto) return null;
	const p = {};
	Object.keys(CAMPOS).forEach((campo) => {
		const c = CAMPOS[campo];
		p[campo] = c.tipo === 'sn' ? (produto[campo] === 'S' ? 'Sim' : 'Não') : c.tipo === 'opcao' ? c.opcoes[produto[campo]] || '' : produto[campo];
	});
	p.ativo = produto.ativo === 'N' ? 'Inativo' : 'Ativo';
	p.tipo = nomeTipo(produto.tipo);
	// Vínculos com o nome, para o histórico ser legível
	const nomeado = (cod, nome) => (Number(cod) ? `${cod} - ${nome || '?'}` : '');
	p.grupo = nomeado(produto.grupo, produto.grupo_nome);
	p.subgrupo = nomeado(produto.subgrupo, produto.subgrupo_nome);
	p.marca = nomeado(produto.marca, produto.marca_nome);
	p.categoria = nomeado(produto.categoria, produto.categoria_nome);
	p.class_fiscal = produto.ncm ? `${produto.ncm}` : nomeado(produto.class_fiscal, '');
	p.unidades = resumoUnidades(produto.unidades);
	p.precos = resumoPrecos(produto.precos);
	p.beneficios = vinculos.resumoBeneficios(produto.beneficios);
	p.fornecedores = vinculos.resumoFornecedores(produto.fornecedores);
	p.autores = vinculos.resumoAutores(produto.autores);
	p.especialidades = vinculos.resumoEspecialidades(produto.especialidades);
	Object.assign(p, estrutura.interno.camposLog(produto.estrutura));
	// Campos dos módulos instalados (só os que vieram no produto lido, isto é, com o módulo ativo)
	extensoes.paraLog(produto, p);
	return p;
}

/** Colunas do produto para o INSERT/UPDATE (os campos blob do desktop vão em latin1). */
function valoresGravacao(dados) {
	const valores = { ...dados };
	Object.entries(CAMPOS).forEach(([nome, c]) => { if (c.tipo === 'blob' && valores[nome] !== undefined) valores[nome] = paraLatin1(valores[nome]); });
	return valores;
}

/**
 * Como o desktop (CadProdutos.pas, "Fator quantidade"): o fator de uma unidade não muda quando já existe movimento de
 * faturamento (mvto_produtos TIPO F) do produto com aquela unidade (ITEM_UNID) e o fator atual, porque a quantidade
 * desses movimentos está gravada na unidade base calculada com ele. Recusa com 409 listando as unidades.
 */
async function conferirTrocaDeFator(codigo, unidades, atuais, transaction) {
	const bloqueadas = [];
	for (const u of unidades) {
		const atual = u.codigo && atuais.find((a) => a.codigo === u.codigo);
		if (!atual || Math.abs(Number(atual.fator_qtde) - Number(u.fator_qtde)) < 0.0000005) continue;
		const [uso] = await consultar(`SELECT COUNT(*) qtd FROM ${PRINCIPAL}.mvto_produtos
			WHERE TIPO = 'F' AND PRODUTO = :codigo AND ITEM_UNID = :item AND ABS(FATOR_QTDE - :fator) < 0.0000005`,
		{ codigo, item: atual.item, fator: Number(atual.fator_qtde) }, transaction);
		if (Number(uso.qtd) > 0) bloqueadas.push({ sigla: String(atual.sigla || u.sigla).trim(), fator: Number(atual.fator_qtde), movimentos: Number(uso.qtd) });
	}
	if (!bloqueadas.length) return;
	const fmt = (n) => n.toLocaleString('pt-BR', { maximumFractionDigits: 6 });
	throw {
		status: 409,
		message: `Não é possível alterar o fator quantidade: existem movimentos de faturamento deste produto com este fator (${bloqueadas
			.map((b) => `${b.sigla} com fator ${fmt(b.fator)}: ${b.movimentos} movimento${b.movimentos === 1 ? '' : 's'}`).join('; ')}). `
			+ 'A quantidade desses movimentos foi gravada com o fator atual. Para outra embalagem, inclua uma nova unidade de medida com o fator desejado.',
		problemas: bloqueadas,
	};
}

async function gravarUnidades(codigo, unidades, transaction) {
	const atuais = await consultar('SELECT CODIGO codigo, ITEM item, SIGLA sigla, FATOR_QTDE fator_qtde FROM unid_prod WHERE PRODUTO = :codigo', { codigo }, transaction);
	await conferirTrocaDeFator(codigo, unidades, atuais, transaction);
	const mantidas = new Set(unidades.map((u) => u.codigo).filter(Boolean));
	const removidas = atuais.filter((a) => !mantidas.has(a.codigo));
	for (const r of removidas) {
		// Unidade com estoque ou preço não é removida (o desktop guarda o vínculo pelo código)
		const [uso] = await consultar(`SELECT (SELECT COUNT(*) FROM ${PRINCIPAL}.prod_setor WHERE ID_UNID_PROD = :id AND ESTOQUE <> 0) + (SELECT COUNT(*) FROM ${PRINCIPAL}.lote_serie_setor WHERE ID_UNID_PROD = :id) qtd`, { id: r.codigo }, transaction);
		if (Number(uso.qtd) > 0) throw { status: 409, message: 'Uma unidade removida tem estoque registrado nela; mantenha a unidade.' };
		await executar(`UPDATE ${PRINCIPAL}.prod_setor SET ID_UNID_PROD = NULL WHERE ID_UNID_PROD = :id`, { id: r.codigo }, transaction);
		await servicoPrecos.desvincularUnidade(r.codigo, { transaction });
		await executar('DELETE FROM unid_prod WHERE CODIGO = :id AND PRODUTO = :codigo', { id: r.codigo, codigo }, transaction);
	}
	let item = Math.max(0, ...atuais.filter((a) => mantidas.has(a.codigo)).map((a) => Number(a.item)));
	for (const u of unidades) {
		const valores = { ...u, produto: codigo };
		if (u.codigo && atuais.some((a) => a.codigo === u.codigo)) {
			await executar(`UPDATE unid_prod SET CODUNID = :codunid, SIGLA = :sigla, DESCRICAO = :descricao, FRACIONAVEL = :fracionavel,
				FATOR_QTDE = :fator_qtde, FATOR_VAL = :fator_val, PADR_ENT = :padr_ent, PADR_SAI = :padr_sai, CODIGO_BARRAS = :codigo_barras,
				SIGLA_UNIDADE_TRIBUTARIA = :sigla_unidade_tributaria, CONVERSAO_UNIDADE_TRIBUTARIA = :conversao_unidade_tributaria
				WHERE CODIGO = :codigo AND PRODUTO = :produto`, valores, transaction);
		} else {
			valores.item = ++item;
			await executar(`INSERT INTO unid_prod (PRODUTO, ITEM, CODUNID, SIGLA, DESCRICAO, FRACIONAVEL, FATOR_QTDE, FATOR_VAL, PADR_ENT, PADR_SAI,
				CODIGO_BARRAS, SIGLA_UNIDADE_TRIBUTARIA, CONVERSAO_UNIDADE_TRIBUTARIA)
				VALUES (:produto, :item, :codunid, :sigla, :descricao, :fracionavel, :fator_qtde, :fator_val, :padr_ent, :padr_sai,
				:codigo_barras, :sigla_unidade_tributaria, :conversao_unidade_tributaria)`, valores, transaction);
		}
	}
}

/**
 * Unidade padrão de entrada nas linhas de prod_setor, como o cadastro de produtos do desktop (CadProdutos.pas): trocar
 * a unidade de entrada converte o saldo de cada setor para a nova unidade (saldo / fator novo × fator antigo); mudar só
 * o fator da mesma unidade atualiza o fator das linhas sem converter. Feito pela rotina única de estoque (log próprio).
 */
async function sincronizarUnidadeEntrada(codigo, unidadesAntes, opcoes) {
	const antiga = (unidadesAntes || []).find((u) => u.padr_ent === 'S') || null;
	const [nova] = await consultar("SELECT CODIGO codigo, FATOR_QTDE fator_qtde FROM unid_prod WHERE PRODUTO = :codigo AND PADR_ENT = 'S' ORDER BY ITEM LIMIT 1", { codigo }, opcoes.transaction);
	if (!nova) return;
	const mesmaUnidade = antiga && Number(antiga.codigo) === Number(nova.codigo);
	if (mesmaUnidade && Number(antiga.fator_qtde) === Number(nova.fator_qtde)) return;
	await estoque.converterUnidade({
		produto: codigo, idUnidade: nova.codigo, fatorNovo: Number(nova.fator_qtde) || 1,
		// Unidade de entrada trocada: converte; mesma unidade (só o fator mudou) ou sem unidade de entrada antes: não converte
		fatorAntigo: antiga && !mesmaUnidade ? Number(antiga.fator_qtde) || 1 : 0,
	}, { ...opcoes, documento: { tipo: 'PRODUTO', chave: codigo } });
}

/**
 * Preço e promoção por tabela, pelo serviço único de preços (services/precos): LBV, LBC, ponto de equilíbrio,
 * descontos máximos e o log de preços acompanham o preço digitado.
 */
async function gravarPrecos(codigo, lista, transaction, usuario = 0) {
	const [saida] = await consultar("SELECT CODIGO codigo FROM unid_prod WHERE PRODUTO = :codigo AND PADR_SAI = 'S' LIMIT 1", { codigo }, transaction);
	const tabelas = await consultar("SELECT CODIGO codigo, PADRAO padrao FROM tab_precos WHERE ATIVO = 'S'", {}, transaction);
	for (const p of lista) {
		const tabela = tabelas.find((t) => Number(t.codigo) === p.tabela);
		if (!tabela) continue;
		await servicoPrecos.gravarPrecoManual({
			produto: codigo, tabela: p.tabela, preco: p.preco, promocao: p.promocao, validProm: p.valid_prom,
			unidProd: saida ? saida.codigo : null, criarSeZerado: tabela.padrao === 'S', promocional: p.promocional,
		}, { transaction, usuario, origem: 'P' });
	}
}

/** Tabela padrão que não veio na lista do produto novo: linha com preço zero (gravarPrecos cria a linha da padrão). */
async function padraoSemPreco(precos) {
	const padrao = await consultar("SELECT CODIGO codigo FROM tab_precos WHERE ATIVO = 'S' AND PADRAO = 'S'");
	return padrao.filter((t) => !(precos || []).some((p) => p.tabela === Number(t.codigo))).map((t) => ({ tabela: Number(t.codigo), preco: 0, promocao: 0, valid_prom: SEM_DATA }));
}

const colunasProduto = (dados) => Object.keys({ ...CAMPOS, ...extensoes.todosCampos() }).filter((campo) => dados[campo] !== undefined);

async function precosAlterados(codigo, precos) {
	if (!precos) return false;
	const atuais = codigo ? (await lerProduto(codigo)).precos : [];
	return precos.some((p) => {
		const a = atuais.find((x) => Number(x.tabela) === p.tabela) || {};
		return Number(a.preco || 0) !== p.preco || Number(a.promocao || 0) !== p.promocao || (p.promocao > 0 && String(a.valid_prom || SEM_DATA) !== p.valid_prom)
			|| (p.promocional !== undefined && (a.promocional === 'S') !== p.promocional);
	});
}

/**
 * Benefícios fiscais, fornecedores, autores e especialidades da tela (só quando vêm no corpo) e o cBenef único do produto (CBENEF_PROD), que
 * acompanha o código da primeira linha da grade, como o desktop (a NF-e usa a grade, por empresa e CST).
 */
async function montarVinculos(body, dados, antes, problemas, modulos = []) {
	const beneficios = await vinculos.montarBeneficios(body.beneficios, antes ? antes.beneficios : [], problemas);
	const fornecedores = await vinculos.montarFornecedores(body.fornecedores, antes ? antes.fornecedores : [], antes ? antes.codigo : 0, problemas);
	// Autores (fornecedores com a comissão de direitos autorais): só com o módulo Editora; sem ele, ficam como estão
	const comEditora = await editoraAtiva();
	const autores = comEditora
		? await vinculos.montarAutores(body.autores, antes ? antes.autores : [], problemas)
		: { autores: null, mudou: false };
	// Especialidades (Editora > Cadastro > Especialidades): também só com o módulo Editora, como a aba do desktop
	const especialidades = comEditora
		? await vinculos.montarEspecialidades(body.especialidades, antes ? antes.especialidades : [], problemas)
		: { especialidades: null, mudou: false };
	if (beneficios.beneficios) dados.cbenef = beneficios.beneficios.length ? beneficios.beneficios[0].codigo : '';
	// Estrutura (composição, com_prod): só quando vem no corpo; com as colunas extras dos módulos ativos
	const modulosEstrutura = await extensoes.estruturaAtiva(modulos);
	const extensao = modulosEstrutura.length ? { modulos: modulosEstrutura, contexto: { dados, antes } } : null;
	const composicao = await estrutura.interno.montarEstrutura(body.estrutura, antes ? antes.estrutura : [], antes ? antes.codigo : 0, problemas, undefined, extensao);
	composicao.colunas = extensao ? extensoes.colunasEstrutura(modulosEstrutura) : null;
	composicao.mudouExtras = !!(composicao.mudouModulos && composicao.mudouModulos.size);
	return { beneficios, fornecedores, autores, especialidades, composicao };
}

const respostaConfirmar = (res, confirmar) => res.status(409).json({ message: confirmar.mensagem, titulo: confirmar.titulo, confirmar: confirmar.chave });

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO.novo, req.userId)) return semPermissao(res, 'cadastrar produtos', 'Novo (009.02)');
	const body = { ...(req.body || {}) };
	try {
		// Valores iniciais do produto novo como o desktop: tipo 8, nível e M.P.T. pelos parâmetros, desconto máximo "Não"
		const regras = await vinculos.regras();
		if (body.mov_saldo === undefined) body.mov_saldo = regras.mov_saldo_padrao;
		if (body.nivel === undefined) body.nivel = regras.nivel_padrao;
		if (body.usar_desc === undefined) body.usar_desc = regras.usar_desc_padrao;
		const { dados, problemas, confirmar, modulos } = await montarProduto(body, null, undefined, regras);
		const unidades = await montarUnidades(body.unidades, problemas);
		conferirUnidadeBase(unidades, problemas);
		await conferirSerie(dados, unidades, problemas);
		await loteCadastro.preparar({ antes: null, dados }, problemas);
		const precos = montarPrecos(body.precos, problemas);
		const { beneficios, fornecedores, autores, especialidades, composicao } = await montarVinculos(body, dados, null, problemas, modulos);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), problemas });
		if (confirmar) return respostaConfirmar(res, confirmar);
		if (await precosAlterados(0, precos) && !await podeAlterarPrecos(req.userId)) return semPermissaoPrecos(res, 'informar preços de produtos');
		// Permissão própria de cada módulo instalado para os campos dele
		const negadoModulo = await extensoes.semPermissao(req, modulos, dados, null, composicao.mudouModulos);
		if (negadoModulo) return res.status(403).json({ message: negadoModulo });

		const codigo = await publico.transaction(async (transaction) => {
			const campos = colunasProduto(dados);
			const data = hoje();
			const id = await inserir(`INSERT INTO cad_prod (${campos.map((c) => '`' + campoDe(c).coluna + '`').join(', ')}, DATA_CADASTRO, DATA_RECAD, DATA_LANCAMENTO)
				VALUES (${campos.map((c) => ':' + c).join(', ')}, :data, :data, :data)`, { ...valoresGravacao(dados), data }, transaction);
			await gravarUnidades(id, unidades, transaction);
			if (precos) await gravarPrecos(id, precos, transaction, req.userId);
			// A tabela padrão sempre tem a linha do produto (mesmo sem preço), como antes do bloco de uma tabela por vez
			await gravarPrecos(id, await padraoSemPreco(precos), transaction, req.userId);
			if (beneficios.beneficios && beneficios.beneficios.length) await vinculos.gravarBeneficios(id, beneficios.beneficios, transaction);
			if (fornecedores.fornecedores && fornecedores.fornecedores.length) await vinculos.gravarFornecedores(id, fornecedores.fornecedores, [], transaction);
			if (autores.autores && autores.autores.length) await vinculos.gravarAutores(id, autores.autores, transaction);
			if (especialidades.especialidades && especialidades.especialidades.length) await vinculos.gravarEspecialidades(id, especialidades.especialidades, transaction);
			if (composicao.estrutura && composicao.estrutura.length) await estrutura.interno.gravarEstrutura(id, composicao.estrutura, [], transaction, composicao.colunas);
			// Como o desktop: o produto novo já nasce nos setores ativos (saldo zero, unidade de entrada)
			await estoque.criarLinhasSetores(id, { transaction, req });
			return id;
		});
		const produto = await lerProduto(codigo);
		await auditoria.registrar(req, { ...logCom(produto), registroId: codigo, acao: 'I', depois: paraLog(produto), descricao: produto.descricao });
		// Mercos: o produto (com o preço) entra na fila, como o desktop ao gravar
		await require('../../services/integracao/mercos/enfileirar').aoGravar('PRODUTO', codigo);
		await require('../../services/integracao/anymarket/enfileirar').produto(codigo);
		await require('../../services/integracao/commerceplus/enfileirar').produto(codigo);
		await require('../../services/integracao/tray/enfileirar').produto(codigo);
		await require('../../services/integracao/wapstore/enfileirar').produto(codigo);
		await require('../../services/integracao/distribuidor/enfileirar').produto(codigo);
		res.json({ ...produto, estrutura_alterada: !!(composicao.estrutura && composicao.estrutura.length) });
	} catch (erro) {
		if (erro && erro.status) return res.status(erro.status).json({ message: erro.message });
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO.alterar, req.userId)) return semPermissao(res, 'alterar produtos', 'Alterar (009.03)');
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	const body = req.body || {};
	try {
		const antes = await lerProduto(codigo);
		if (!antes) return res.status(404).json({ message: `Produto ${req.params.id} não encontrado.` });

		const regras = await vinculos.regras();
		const { dados, problemas, confirmar, modulos } = await montarProduto(body, antes, undefined, regras);
		// Sem a lista de unidades no corpo, mantém as gravadas (a unidade base é conferida quando a tela manda as unidades)
		const unidades = await montarUnidades(body.unidades === undefined ? antes.unidades : body.unidades, problemas);
		if (body.unidades !== undefined) conferirUnidadeBase(unidades, problemas);
		await conferirSerie(dados, unidades, problemas);
		// Controla lote/série: só muda sem estoque e fora da grade; desligar só sem lote identificado (como o desktop)
		const mudancaLote = await loteCadastro.preparar({ antes, dados }, problemas);
		const precos = montarPrecos(body.precos, problemas);
		const { beneficios, fornecedores, autores, especialidades, composicao } = await montarVinculos(body, dados, antes, problemas, modulos);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), problemas });
		if (confirmar) return respostaConfirmar(res, confirmar);
		// Permissão própria de cada módulo instalado para os campos dele
		const negadoModulo = await extensoes.semPermissao(req, modulos, dados, antes, composicao.mudouModulos);
		if (negadoModulo) return res.status(403).json({ message: negadoModulo });
		const mudouMargem = dados.nivel !== texto(antes.nivel) || dados.usar_desc !== antes.usar_desc;
		if ((mudouMargem || await precosAlterados(codigo, precos)) && !await podeAlterarPrecos(req.userId)) {
			return semPermissaoPrecos(res, mudouMargem ? 'alterar o nível ou o desconto máximo de produtos' : 'alterar preços de produtos');
		}
		// Bloco de preços (uma tabela por vez, com LBV/LBC, margem, promoção e descontos): conferido antes de gravar
		const edicoesPreco = await precosProduto.interno.conferirGravacao(req, body.precos_edicoes);
		if (edicoesPreco.erro) {
			const e = edicoesPreco.erro;
			return e.funcoes ? precosProduto.interno.semPermissao(res, e.acao, e.funcoes) : res.status(e.status).json({ message: e.message });
		}

		let lotesAplicado = null;
		await publico.transaction(async (transaction) => {
			const campos = colunasProduto(dados);
			const data = hoje();
			await executar(`UPDATE cad_prod SET ${campos.map((c) => '`' + campoDe(c).coluna + '` = :' + c).join(', ')}, DATA_RECAD = :data WHERE CODIGO = :codigo`, { ...valoresGravacao(dados), data, codigo }, transaction);
			// Ligou: cria o lote vazio e liga a ele balanços, pedidos e movimentos; desligou: apaga o lote vazio (desktop)
			lotesAplicado = await loteCadastro.aplicar({ codigo, mudanca: mudancaLote, transaction });
			await gravarUnidades(codigo, unidades, transaction);
			if (precos) await gravarPrecos(codigo, precos, transaction, req.userId);
			if (edicoesPreco.lista.length) await precosProduto.interno.gravar(codigo, edicoesPreco.lista, { transaction, usuario: req.userId });
			if (beneficios.mudou) await vinculos.gravarBeneficios(codigo, beneficios.beneficios, transaction);
			if (fornecedores.mudou) await vinculos.gravarFornecedores(codigo, fornecedores.fornecedores, antes.fornecedores, transaction);
			if (autores.mudou) await vinculos.gravarAutores(codigo, autores.autores, transaction);
			if (especialidades.mudou) await vinculos.gravarEspecialidades(codigo, especialidades.especialidades, transaction);
			if (composicao.mudou || composicao.mudouExtras) await estrutura.interno.gravarEstrutura(codigo, composicao.estrutura, antes.estrutura, transaction, composicao.colunas);
			await sincronizarUnidadeEntrada(codigo, antes.unidades, { transaction, req });
			// Registro 0205 do SPED: a descrição anterior, como o desktop
			await vinculos.gravarReg205({ produto: codigo, descricaoAnterior: antes.descricao, descricaoNova: dados.descricao, dataCadastro: antes.data_cadastro, hoje: data }, transaction);
		});
		const depois = await lerProduto(codigo);
		await auditoria.registrar(req, { ...logCom(antes, depois), registroId: codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: depois.descricao });
		// Mercos: o produto (com o preço) entra na fila, como o desktop ao gravar
		await require('../../services/integracao/mercos/enfileirar').aoGravar('PRODUTO', codigo);
		await require('../../services/integracao/anymarket/enfileirar').produto(codigo);
		await require('../../services/integracao/commerceplus/enfileirar').produto(codigo);
		await require('../../services/integracao/tray/enfileirar').produto(codigo);
		await require('../../services/integracao/wapstore/enfileirar').produto(codigo);
		await require('../../services/integracao/distribuidor/enfileirar').produto(codigo);
		// A tela pergunta se atualiza o custo pela composição quando a estrutura mudou (como o desktop)
		res.json({ ...depois, estrutura_alterada: composicao.mudou, lotes_aplicado: lotesAplicado });
	} catch (erro) {
		if (erro && erro.status) return res.status(erro.status).json({ message: erro.message });
		const tabela = referenciaBloqueada(erro);
		if (tabela) return res.status(409).json({ message: `Uma unidade removida ainda é usada na tabela ${tabela} do MaestriaTech desktop; mantenha a unidade.` });
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO.excluir, req.userId)) return semPermissao(res, 'excluir produtos', 'Excluir (009.04)');
	const codigos = String(req.params.id).split(',').map((v) => Number(helper.verificarDecodificarPk(v)) || 0).filter(Boolean);
	try {
		const produtos = [];
		for (const codigo of codigos) {
			const produto = await lerProduto(codigo);
			if (produto) produtos.push(produto);
		}
		if (!produtos.length) return res.status(404).json({ message: `Produto(s) ${req.params.id} não encontrado(s).` });

		// Produto com movimento, saldo ou integração não é excluído: o caminho é inativar
		const bloqueados = [];
		for (const produto of produtos) {
			const usos = await emUso(USOS(), { codigo: produto.codigo });
			if (usos.length) bloqueados.push(`${produto.codigo} - ${produto.descricao}: ${usos.join(', ')}`);
		}
		if (bloqueados.length) return res.status(409).json({ message: `Produto com movimento não pode ser excluído; inative o cadastro. ${bloqueados.join('; ')}` });
		const mercos = require('../../services/integracao/mercos/enfileirar');
		const codigosMercos = await mercos.codigosNaMercos('PRODUTO', produtos.map((p) => p.codigo));

		await publico.transaction(async (transaction) => {
			for (const produto of produtos) {
				const repl = { codigo: produto.codigo };
				await executar(`DELETE FROM ${PRINCIPAL}.prod_setor WHERE PRODUTO = :codigo AND ESTOQUE = 0`, repl, transaction);
				await servicoPrecos.excluirPrecosProduto(produto.codigo, { transaction });
				for (const tabela of ['unid_prod', 'carac_prod', 'fotos_prod']) {
					await executar(`DELETE FROM ${tabela} WHERE PRODUTO = :codigo`, repl, transaction);
				}
				// Vínculos do cadastro que não são movimento: fornecedores do produto e benefício fiscal por empresa/CST
				await executar(`DELETE FROM ${PRINCIPAL}.for_prod WHERE PRODUTO = :codigo`, repl, transaction);
				await executar('DELETE FROM beneficio_fiscal_produto WHERE PRODUTO_ID = :codigo', repl, transaction);
				// Autores do produto (módulo Editora)
				await vinculos.apagarAutores(produto.codigo, transaction);
				await vinculos.apagarEspecialidades(produto.codigo, transaction);
				// Estrutura e serviços do próprio produto (componente de outro produto já foi barrado nos usos)
				await estrutura.interno.excluirEstrutura(produto.codigo, transaction);
				// Lote vazio do controle de lote/série (lote identificado já foi barrado nos usos)
				await loteCadastro.apagarNaExclusao(produto.codigo, transaction);
				// Anexos do produto (anexos_produto/_itens; nas bases com a chave estrangeira já sairiam em cascata)
				await require('./produto_anexos').apagarDoProduto(produto.codigo, transaction);
				// Comissão de montagem e códigos extras (seções que vieram do menu de contexto do desktop)
				await require('./produto_extras').apagarDoProduto(produto.codigo, transaction);
				await executar('DELETE FROM cad_prod WHERE CODIGO = :codigo', repl, transaction);
			}
		});
		for (const produto of produtos) await auditoria.registrar(req, { ...logCom(produto), registroId: produto.codigo, acao: 'E', antes: paraLog(produto), descricao: produto.descricao });
		// Mercos: o produto excluído sai da Mercos (um envio por código, na empresa dona do código)
		await mercos.aoExcluir('PRODUTO', codigosMercos);
		res.json({ message: `${produtos.length} produto(s) removido(s).` });
	} catch (erro) {
		const tabela = referenciaBloqueada(erro);
		if (tabela) return res.status(409).json({ message: `O produto não pode ser excluído porque ainda é usado na tabela ${tabela} do MaestriaTech desktop; inative o cadastro.` });
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

// ---------- Fotos ----------
// Gravadas como o SAX desktop grava, pelo parâmetro GRAVAR_FOTO (imagem no banco ou arquivo na pasta de fotos):
// regras em controllers/compra/produto_fotos.js. A de sequência 1 é a principal.

const TAMANHO_MAX_FOTO = 5 * 1024 * 1024;
const tipoImagem = fotos.tipoImagem;

// Nome do arquivo (modo "caminho na pasta") vem no campo arquivo; imagem no banco vem com arquivo vazio
async function listarFotos(codigo, transaction) {
	const linhas = await consultar(`SELECT CODIGO codigo, SEQ seq, DESCRICAO descricao, IF(LENGTH(FOTO) <= 255, FOTO, NULL) curto
		FROM fotos_prod WHERE PRODUTO = :codigo ORDER BY SEQ`, { codigo }, transaction);
	return linhas.map(({ curto, ...f }) => {
		const c = fotos.conteudoFoto(curto);
		return { ...f, arquivo: c.tipo === 'arquivo' ? c.nome : '' };
	});
}

/**
 * Renumera as fotos (1, 2, 3...) na ordem pedida; a primeira vira a principal. Os arquivos da pasta de fotos com o nome
 * dado pelo cadastro (<produto>-<seq>.<ext>) acompanham a sequência nova, como o Renumerar do desktop.
 */
async function renumerarFotos(codigo, ordem, transaction) {
	await executar('UPDATE fotos_prod SET SEQ = SEQ + 100000 WHERE PRODUTO = :codigo', { codigo }, transaction);
	for (const [i, id] of ordem.entries()) {
		await executar('UPDATE fotos_prod SET SEQ = :seq WHERE CODIGO = :id AND PRODUTO = :codigo', { seq: i + 1, id, codigo }, transaction);
	}
	const linhas = await consultar('SELECT CODIGO codigo, SEQ seq, IF(LENGTH(FOTO) <= 255, FOTO, NULL) foto FROM fotos_prod WHERE PRODUTO = :codigo ORDER BY SEQ', { codigo }, transaction);
	const cfg = await fotos.configuracao(transaction);
	for (const m of fotos.renomearArquivos(cfg, codigo, linhas)) {
		await executar('UPDATE fotos_prod SET FOTO = :nome WHERE CODIGO = :id', { nome: m.nome, id: m.codigo }, transaction);
	}
}

/** GET /produto/:id/fotos — só a relação das fotos (código, sequência, descrição), sem o conteúdo. */
module.exports.fotoListar = async function (req, res) {
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const lista = await listarFotos(codigo);
		res.json(lista.map((f) => ({ codigo: f.codigo, seq: f.seq, descricao: f.descricao || '', principal: f.seq === Math.min(...lista.map((x) => x.seq)) })));
	} catch (erro) {
		console.error('Fotos do produto:', erro);
		res.status(500).json({ message: 'Erro ao listar as fotos do produto.' });
	}
};

module.exports.fotoArquivo = async function (req, res) {
	try {
		const [foto] = await consultar('SELECT PRODUTO produto, FOTO foto FROM fotos_prod WHERE CODIGO = :id', { id: Number(req.params.codigo) || 0 });
		const conteudo = foto ? fotos.conteudoFoto(foto.foto) : { tipo: 'vazia' };
		let imagem = null;
		if (conteudo.tipo === 'imagem') imagem = { buffer: conteudo.buffer, mime: conteudo.mime };
		// Gravada pelo desktop (ou pelo SAX Web) como arquivo na pasta de fotos
		else if (conteudo.tipo === 'arquivo') imagem = await fotos.lerArquivo(conteudo.nome);
		if (!imagem) return res.status(404).end();
		// ?largura= devolve a miniatura (cache e ETag: services/compras/produto_miniatura.js)
		return await require('../../services/compras/produto_miniatura').responder(req, res, imagem);
	} catch (erro) {
		console.log(erro);
		res.status(500).end();
	}
}

module.exports.fotoEnviar = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO.foto, req.userId)) return semPermissao(res, 'incluir fotos de produtos', 'Foto (009.09)');
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	const [produto] = await consultar('SELECT CODIGO codigo, DESCRICAO descricao FROM cad_prod WHERE CODIGO = :codigo', { codigo });
	if (!produto) return res.status(404).json({ message: 'Produto não encontrado.' });

	const form = new formidable.IncomingForm({ maxFileSize: TAMANHO_MAX_FOTO });
	form.parse(req, async (erroForm, campos, arquivos) => {
		const arquivo = arquivos && (arquivos.foto || Object.values(arquivos)[0]);
		let gravado = null;
		let cfg = null;
		try {
			if (erroForm) return res.status(422).json({ message: 'A foto deve ter até 5 MB.' });
			if (!arquivo) return res.status(422).json({ message: 'Escolha a foto.' });
			const conteudo = fs.readFileSync(arquivo.filepath);
			const mime = tipoImagem(conteudo);
			cfg = await fotos.configuracao();
			if (!mime) return res.status(422).json({ message: 'O arquivo não é uma imagem JPG ou PNG.' });
			// Só os formatos que o SAX desktop abre no modo do parâmetro GRAVAR_FOTO
			if (!fotos.formatosAceitos(cfg).includes(mime)) return res.status(422).json({ message: fotos.recusaFormato(cfg) });
			const descricao = String(arquivo.originalFilename || 'FOTO').replace(/\.[^.]+$/, '').slice(0, 100);
			await publico.transaction(async (transaction) => {
				const [{ seq }] = await consultar('SELECT COALESCE(MAX(SEQ), 0) + 1 seq FROM fotos_prod WHERE PRODUTO = :codigo', { codigo }, transaction);
				gravado = fotos.gravarNova(cfg, { produto: codigo, seq, buffer: conteudo, mime });
				await inserir('INSERT INTO fotos_prod (PRODUTO, SEQ, DESCRICAO, FOTO) VALUES (:codigo, :seq, :descricao, :foto)', { codigo, seq, descricao, foto: gravado.valor }, transaction);
			});
			await fotos.gravarCopias(codigo);
			await require('../../services/integracao/mercos/enfileirar').aoGravar('FOTO_PRODUTO', codigo); // Mercos: fotos novas na fila (etapa 5)
			await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: { foto: '' }, depois: { foto: descricao }, rotulos: { foto: 'Foto incluída' }, descricao: produto.descricao });
			await require('../../services/integracao/anymarket/enfileirar').fotosProduto(codigo);
			await require('../../services/integracao/commerceplus/enfileirar').produto(codigo);
			await require('../../services/integracao/tray/enfileirar').produto(codigo);
			await require('../../services/integracao/wapstore/enfileirar').produto(codigo);
			await require('../../services/integracao/distribuidor/enfileirar').produto(codigo);
			res.json(await listarFotos(codigo));
		} catch (erro) {
			// Arquivo copiado para a pasta e gravação desfeita: não deixa o arquivo solto
			if (gravado && gravado.arquivo && cfg) fotos.apagarArquivo(cfg, codigo, gravado.arquivo);
			console.log(erro);
			res.status(500).send({ erro: erro.message || erro });
		} finally {
			if (arquivo && arquivo.filepath) fs.unlink(arquivo.filepath, () => {});
		}
	});
}

module.exports.fotoOrdenar = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO.foto, req.userId)) return semPermissao(res, 'alterar fotos de produtos', 'Foto (009.09)');
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	try {
		const atuais = await listarFotos(codigo);
		const pedida = (Array.isArray(req.body && req.body.ordem) ? req.body.ordem : []).map(Number);
		const ordem = pedida.filter((id) => atuais.some((f) => f.codigo === id));
		atuais.forEach((f) => { if (!ordem.includes(f.codigo)) ordem.push(f.codigo); });
		await publico.transaction((transaction) => renumerarFotos(codigo, ordem, transaction));
		await fotos.gravarCopias(codigo);
		await require('../../services/integracao/mercos/enfileirar').aoGravar('FOTO_PRODUTO', codigo); // Mercos: fotos novas na fila (etapa 5)
		await require('../../services/integracao/anymarket/enfileirar').fotosProduto(codigo);
		await require('../../services/integracao/commerceplus/enfileirar').produto(codigo);
		await require('../../services/integracao/tray/enfileirar').produto(codigo);
		await require('../../services/integracao/wapstore/enfileirar').produto(codigo);
		await require('../../services/integracao/distribuidor/enfileirar').produto(codigo);
		res.json(await listarFotos(codigo));
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.fotoRemover = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO.foto, req.userId)) return semPermissao(res, 'remover fotos de produtos', 'Foto (009.09)');
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	const id = Number(req.params.foto) || 0;
	try {
		const atuais = await listarFotos(codigo);
		const foto = atuais.find((f) => f.codigo === id);
		if (!foto) return res.status(404).json({ message: 'Foto não encontrada.' });
		await publico.transaction(async (transaction) => {
			await executar('DELETE FROM fotos_prod WHERE CODIGO = :id AND PRODUTO = :codigo', { id, codigo }, transaction);
			// Como o desktop ao excluir o item: o arquivo da foto na pasta também é apagado
			if (foto.arquivo) fotos.apagarArquivo(await fotos.configuracao(transaction), codigo, foto.arquivo);
			await renumerarFotos(codigo, atuais.filter((f) => f.codigo !== id).map((f) => f.codigo), transaction);
		});
		await fotos.gravarCopias(codigo);
		await require('../../services/integracao/mercos/enfileirar').aoGravar('FOTO_PRODUTO', codigo); // Mercos: fotos novas na fila (etapa 5)
		const [produto] = await consultar('SELECT DESCRICAO descricao FROM cad_prod WHERE CODIGO = :codigo', { codigo });
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: { foto: foto.descricao }, depois: { foto: '' }, rotulos: { foto: 'Foto removida' }, descricao: produto ? produto.descricao : '' });
		await require('../../services/integracao/anymarket/enfileirar').fotosProduto(codigo);
		await require('../../services/integracao/commerceplus/enfileirar').produto(codigo);
		await require('../../services/integracao/tray/enfileirar').produto(codigo);
		await require('../../services/integracao/wapstore/enfileirar').produto(codigo);
		await require('../../services/integracao/distribuidor/enfileirar').produto(codigo);
		res.json(await listarFotos(codigo));
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.tipoImagem = tipoImagem;
// Usados pelo cadastro de grades, que grava os produtos das variações com as mesmas regras
module.exports.interno = { CAMPOS, USOS, montarProduto, conferirUnidadeBase, montarVinculos, paraLog, consultar, executar, inserir, numero, texto, dataValida, montarUnidades, montarPrecos, gravarUnidades, gravarPrecos, lerProduto, hoje, SEM_DATA, conferirTrocaDeFator, conferirSerie, colunasProduto, campoDe, valoresGravacao, logCom };
module.exports.PERMISSAO = PERMISSAO;
module.exports.semPermissao = semPermissao;
