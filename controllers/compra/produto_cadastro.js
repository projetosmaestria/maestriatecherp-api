const fs = require('fs');
const formidable = require('formidable');
const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { emUso, referenciaBloqueada, PRINCIPAL } = require('../../utils/usos');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const { camposCompletos, colunasCompletas, permissaoDosCampos } = require('./produto_filtros');
const colunasGrid = require('../../utils/colunas_grid');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const estoque = require('../../services/estoque/movimento');
const servicoPrecos = require('../../services/precos');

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
};
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 009 - Cadastro';
const PRODUCAO = bancoEmpresa.banco('producao');
const SEM_DATA = '1899-12-30';
// Tipo do produto (TIPO): só os confirmados têm descrição; os demais aparecem como "Tipo N" (igual à tela)
const TIPOS = { 1: 'Produto para revenda', 7: 'Produto acabado' };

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
	estoque_min: { coluna: 'ESTOQUE_MIN', tipo: 'decimal' },
	estoque_max: { coluna: 'ESTOQUE_MAX', tipo: 'decimal' },
	lote_economico: { coluna: 'LOTE_ECONOMICO', tipo: 'decimal' },
	mov_saldo: { coluna: 'MOV_SALDO', tipo: 'sn', padrao: 'S' },
	contr_lote_serie: { coluna: 'CONTR_LOTE_SERIE', tipo: 'sn', padrao: 'N' },
	peso: { coluna: 'peso', tipo: 'decimal' },
	cm_cubico: { coluna: 'cm_cubico', tipo: 'decimal' },
	volumes: { coluna: 'VOLUMES', tipo: 'decimal' },
	garantia: { coluna: 'GARANTIA', tipo: 'inteiro' },
	msg_produto: { coluna: 'MSG_PRODUTO', tipo: 'texto', max: 255 },
	observacoes: { coluna: 'OBSERVACOES1', tipo: 'texto', max: 65000 },
	descricao_ecommerce: { coluna: 'DESCRICAO_ECOMMERCE', tipo: 'texto', max: 65000 },
	informacao_html: { coluna: 'INFORMACAO_HTML', tipo: 'texto', max: 65000 },
	url_video: { coluna: 'URL_VIDEO', tipo: 'texto', max: 2000 },
};

const ROTULOS = {
	descricao: 'Descrição', descr_reduz: 'Descrição reduzida', tipo: 'Tipo', ativo: 'Situação', grupo: 'Grupo', subgrupo: 'Subgrupo',
	marca: 'Marca', categoria: 'Categoria', class_fiscal: 'Classificação fiscal (NCM)', num_fabricante: 'Código de barras',
	num_original: 'Referência', outro_cod: 'Outro código', produto_sem_gtin: 'Sem GTIN na NF-e', origem: 'Origem', cest: 'CEST',
	cbenef: 'Código de benefício fiscal', estoque_min: 'Estoque mínimo', estoque_max: 'Estoque máximo', lote_economico: 'Lote econômico',
	mov_saldo: 'Movimenta estoque', contr_lote_serie: 'Controla lote/série', peso: 'Peso (kg)', cm_cubico: 'Volume (cm³)', volumes: 'Volumes',
	garantia: 'Garantia (meses)', msg_produto: 'Mensagem ao vender', observacoes: 'Observações', descricao_ecommerce: 'Descrição para e-commerce',
	informacao_html: 'Informações (HTML)', url_video: 'Vídeo', unidades: 'Unidades', precos: 'Preços',
};
const LOG = { tabela: 'cad_prod', entidade: 'Produto', rotulos: ROTULOS };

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
	{ nome: 'lote(s)/série(s)', sql: 'SELECT COUNT(*) qtd FROM lotes_series WHERE PRODUTO = :codigo' },
	{ nome: 'ordem(ns) de serviço', sql: 'SELECT COUNT(*) qtd FROM ordem_servico_item WHERE PRODUTO_ID = :codigo' },
	{ nome: 'produção(ões)', sql: `SELECT COUNT(*) qtd FROM ${PRODUCAO}.producoes WHERE PRODUTO = :codigo` },
	{ nome: 'grade(s)', sql: 'SELECT COUNT(*) qtd FROM itens_grade WHERE PRODUTO = :codigo' },
	{ nome: 'estrutura(s) de produção', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.estrutura_item_caracteristica WHERE SUBPRODUTO = :codigo` },
	{ nome: 'anúncio(s)/integração(ões) de marketplace', sql: 'SELECT (SELECT COUNT(*) FROM itens_anuncio WHERE LIG_ID_PRODUTO = :codigo) + (SELECT COUNT(*) FROM produto_plug4market_anuncio WHERE PRODUTO_ID = :codigo) + (SELECT COUNT(*) FROM produto_wapstore WHERE PRODUTO_ID = :codigo) qtd' },
];

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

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

// filtroSetor: só os setores das empresas liberadas para o usuário (utils/filiais_usuario.js)
const SELECT_LISTA = (filtroSetor = '') => `
	SELECT p.CODIGO codigo, p.DESCRICAO descricao, p.DESCR_REDUZ descr_reduz, p.NUM_FABRICANTE num_fabricante,
		p.NUM_ORIGINAL num_original, p.TIPO tipo, p.ATIVO ativo, p.GRADE grade, p.GRUPO grupo, p.SUBGRUPO subgrupo,
		g.NOME grupo_nome, s.DESCRICAO subgrupo_nome, m.DESCRICAO marca_nome, c.DESCRICAO categoria_nome,
		(SELECT u.SIGLA FROM unid_prod u WHERE u.PRODUTO = p.CODIGO AND u.PADR_SAI = 'S' LIMIT 1) unidade,
		(SELECT t.PRECO FROM prod_tabprecos t JOIN tab_precos tp ON tp.CODIGO = t.TABELA AND tp.PADRAO = 'S' WHERE t.PRODUTO = p.CODIGO AND t.LIG_PROD_REFERENCIA = 0 LIMIT 1) preco,
		(SELECT SUM(e.ESTOQUE) FROM ${PRINCIPAL}.prod_setor e WHERE e.PRODUTO = p.CODIGO${filtroSetor}) estoque
	FROM cad_prod p
	LEFT JOIN cad_pgru g ON g.CODIGO = p.GRUPO
	LEFT JOIN subgrupos s ON s.COD_GRUPO = p.GRUPO AND s.CODIGO = p.SUBGRUPO
	LEFT JOIN cad_pmar m ON m.CODIGO = p.MARCA AND p.MARCA <> 0
	LEFT JOIN cad_categ c ON c.CODIGO = p.CATEGORIA AND p.CATEGORIA <> 0`;

const ORDENACOES = {
	codigo: 'p.CODIGO', descricao: 'TRIM(p.DESCRICAO)', num_fabricante: 'p.NUM_FABRICANTE', grupo_nome: 'g.NOME', marca_nome: 'm.DESCRICAO',
	unidade: 'unidade', preco: 'preco', estoque: 'estoque', ativo: 'p.ATIVO',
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
		// Cada palavra precisa aparecer em algum campo (descrição, códigos ou marca)
		busca.replace(/"/g, '').split(/\s+/).filter(Boolean).slice(0, 8).forEach((palavra, i) => {
			repl['t' + i] = `%${palavra}%`;
			const porCodigo = /^\d+$/.test(palavra) ? ` OR p.CODIGO = :c${i}` : '';
			if (porCodigo) repl['c' + i] = Number(helper.verificarDecodificarPk(palavra));
			where.push(`(p.DESCRICAO LIKE :t${i} OR p.DESCR_REDUZ LIKE :t${i} OR p.NUM_FABRICANTE LIKE :t${i} OR p.NUM_ORIGINAL LIKE :t${i} OR p.OUTRO_COD LIKE :t${i} OR m.DESCRICAO LIKE :t${i}${porCodigo})`);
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
		let { sqlWhere, repl } = filtrosLista(q);

		// Filtros avançados (condições montadas pelo usuário, validadas pelo catálogo de campos)
		if (q.avancado) {
			try {
				const avancado = compilar(q.avancado, await camposCompletos(), { permitido: await permissaoDosCampos(req) });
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
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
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
		const setoresLiberados = await filiais.condicao(req, 'st.FILIAL');
		const filtroSetor = setoresLiberados ? ` AND e.SETOR IN (SELECT st.CODIGO FROM ${PRINCIPAL}.setores st WHERE 1 = 1${setoresLiberados})` : '';
		const select = SELECT_LISTA(filtroSetor).replace('\n\tFROM cad_prod p', `${colunasGrid.selectExtra(COLUNAS, colunas)}\n\tFROM cad_prod p`);
		const data = await consultar(`${select}${sqlWhere} ORDER BY ${order}${limite}`, repl);
		res.json({ total, data });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

async function lerProduto(codigo, transaction) {
	const colunas = Object.entries(CAMPOS).map(([nome, c]) => `p.\`${c.coluna}\` \`${nome}\``).join(', ');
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

	if (produto.cest === '0') produto.cest = '';
	for (const campo of ['observacoes', 'descricao_ecommerce', 'informacao_html']) {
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
			t.VALID_PROM valid_prom, t.PRECO_MINIMO preco_minimo, t.LBV lbv, t.LBC lbc, t.DATA_ULTIMA_ATUALIZACAO atualizado_em
		FROM tab_precos tp
		LEFT JOIN prod_tabprecos t ON t.TABELA = tp.CODIGO AND t.PRODUTO = :codigo AND t.LIG_PROD_REFERENCIA = 0
		WHERE tp.ATIVO = 'S' OR t.CODIGO IS NOT NULL
		ORDER BY tp.PADRAO = 'S' DESC, tp.DESCRICAO`, { codigo }, transaction);
	produto.precos.forEach((p) => { if (!dataValida(p.valid_prom)) p.valid_prom = null; });
	return produto;
}

module.exports.read = async function (req, res) {
	try {
		// Produto novo: só as tabelas de preço ativas, para a tela montar os campos de preço
		if (req.params.id === 'novo') {
			const precos = await consultar("SELECT CODIGO tabela, DESCRICAO tabela_nome, PADRAO padrao FROM tab_precos WHERE ATIVO = 'S' ORDER BY PADRAO = 'S' DESC, DESCRICAO");
			return res.json({ precos });
		}
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const produto = await lerProduto(codigo);
		if (!produto) return res.status(404).json({ message: 'Produto não encontrado.' });

		// Custos só para quem pode vê-los
		if (!await helper.verificarPermissao(PERMISSAO.custos, req.userId)) {
			produto.ult_custo = null;
			produto.custo_medio = null;
			produto.precos.forEach((p) => { p.lbv = null; p.lbc = null; });
			produto.custos_ocultos = true;
		}
		produto.estoque = await consultar(`
			SELECT e.SETOR setor, st.NOME setor_nome, e.ESTOQUE estoque
			FROM ${PRINCIPAL}.prod_setor e LEFT JOIN ${PRINCIPAL}.setores st ON st.CODIGO = e.SETOR
			WHERE e.PRODUTO = :codigo AND e.ESTOQUE <> 0 ORDER BY st.NOME`, { codigo }).catch(() => []);
		produto.fotos = await consultar('SELECT CODIGO codigo, SEQ seq, DESCRICAO descricao FROM fotos_prod WHERE PRODUTO = :codigo ORDER BY SEQ', { codigo });
		produto.usos = await emUso(USOS(), { codigo });
		res.json(produto);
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
 */
async function montarProduto(body, atual = null, transaction) {
	const codigoAtual = atual ? atual.codigo : 0;
	const dados = {};
	const problemas = [];
	let confirmar = null;
	for (const [nome, c] of Object.entries(CAMPOS)) {
		const valor = body[nome] === undefined && atual ? atual[nome] : body[nome];
		if (c.tipo === 'texto') {
			let v = texto(valor);
			if (v.length > c.max) problemas.push(`${ROTULOS[nome]}: até ${c.max} caracteres`);
			dados[nome] = v;
		} else if (c.tipo === 'sn') {
			dados[nome] = ['S', 'N'].includes(valor) ? valor : c.padrao;
		} else {
			const n = numero(valor);
			if (Number.isNaN(n) || n < 0) problemas.push(`${ROTULOS[nome]}: valor inválido`);
			dados[nome] = c.tipo === 'inteiro' ? Math.trunc(n || 0) : (n || 0);
		}
	}
	if (!dados.descricao) problemas.push('Informe a descrição');
	if ((body.tipo === undefined && !atual) || body.tipo === '' || body.tipo === null || dados.tipo > 11) problemas.push('Informe o tipo do produto');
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
	if (!dados.cest) dados.cest = '0';
	if (dados.estoque_max && dados.estoque_min > dados.estoque_max) problemas.push('O estoque mínimo é maior que o máximo');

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
			else if (body.confirmar_codigo_barras !== true) confirmar = `Já existe um produto cadastrado com este código de barras (${outro.codigo} - ${String(outro.descricao || '').trim()}). Deseja prosseguir com a gravação?`;
		}
	}
	return { dados, problemas, confirmar };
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
		if (promocao > 0 && !dataValida(p.valid_prom)) problemas.push(`${nome}: informe até quando vale a promoção`);
		return { tabela: Number(p.tabela) || 0, preco: preco || 0, promocao: promocao || 0, valid_prom: promocao > 0 && dataValida(p.valid_prom) ? p.valid_prom : SEM_DATA, nome };
	});
}

// ---------- Gravação ----------

const resumoUnidades = (lista) => (lista || []).map((u) => `${String(u.sigla).trim()} x${Number(u.fator_qtde)}${u.padr_ent === 'S' ? ' (entrada)' : ''}${u.padr_sai === 'S' ? ' (saída)' : ''}`).join('; ');
const resumoPrecos = (lista) => (lista || []).filter((p) => p.codigo || p.preco).map((p) => `${String(p.tabela_nome || p.nome).trim()}: ${Number(p.preco || 0).toFixed(2)}${Number(p.promocao) > 0 ? ` (promoção ${Number(p.promocao).toFixed(2)} até ${p.valid_prom})` : ''}`).join('; ');

function paraLog(produto) {
	if (!produto) return null;
	const p = {};
	Object.keys(CAMPOS).forEach((campo) => { p[campo] = produto[campo]; });
	p.ativo = p.ativo === 'N' ? 'Inativo' : 'Ativo';
	p.tipo = TIPOS[p.tipo] || `Tipo ${p.tipo}`;
	// Vínculos com o nome, para o histórico ser legível
	const nomeado = (cod, nome) => (Number(cod) ? `${cod} - ${nome || '?'}` : '');
	p.grupo = nomeado(produto.grupo, produto.grupo_nome);
	p.subgrupo = nomeado(produto.subgrupo, produto.subgrupo_nome);
	p.marca = nomeado(produto.marca, produto.marca_nome);
	p.categoria = nomeado(produto.categoria, produto.categoria_nome);
	p.class_fiscal = produto.ncm ? `${produto.ncm}` : nomeado(produto.class_fiscal, '');
	p.unidades = resumoUnidades(produto.unidades);
	p.precos = resumoPrecos(produto.precos);
	return p;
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
			unidProd: saida ? saida.codigo : null, criarSeZerado: tabela.padrao === 'S',
		}, { transaction, usuario, origem: 'P' });
	}
}

const colunasProduto = (dados) => Object.keys(CAMPOS).filter((campo) => dados[campo] !== undefined);

async function precosAlterados(codigo, precos) {
	if (!precos) return false;
	const atuais = codigo ? (await lerProduto(codigo)).precos : [];
	return precos.some((p) => {
		const a = atuais.find((x) => Number(x.tabela) === p.tabela) || {};
		return Number(a.preco || 0) !== p.preco || Number(a.promocao || 0) !== p.promocao || (p.promocao > 0 && String(a.valid_prom) !== p.valid_prom);
	});
}

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO.novo, req.userId)) return semPermissao(res, 'cadastrar produtos', 'Novo (009.02)');
	const body = req.body || {};
	try {
		const { dados, problemas, confirmar } = await montarProduto(body);
		const unidades = await montarUnidades(body.unidades, problemas);
		await conferirSerie(dados, unidades, problemas);
		const precos = montarPrecos(body.precos, problemas);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), problemas });
		if (confirmar) return res.status(409).json({ message: confirmar, confirmar: 'codigo_barras' });
		if (await precosAlterados(0, precos) && !await helper.verificarPermissao(PERMISSAO.precos, req.userId)) return semPermissao(res, 'informar preços de produtos', 'Preços/promoções do produto (009.22)');

		const codigo = await publico.transaction(async (transaction) => {
			const campos = colunasProduto(dados);
			const data = hoje();
			const id = await inserir(`INSERT INTO cad_prod (${campos.map((c) => '`' + CAMPOS[c].coluna + '`').join(', ')}, APLICACAO, DATA_CADASTRO, DATA_RECAD, DATA_LANCAMENTO)
				VALUES (${campos.map((c) => ':' + c).join(', ')}, '', :data, :data, :data)`, { ...dados, data }, transaction);
			await gravarUnidades(id, unidades, transaction);
			if (precos) await gravarPrecos(id, precos, transaction, req.userId);
			// Como o desktop: o produto novo já nasce nos setores ativos (saldo zero, unidade de entrada)
			await estoque.criarLinhasSetores(id, { transaction, req });
			return id;
		});
		const produto = await lerProduto(codigo);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'I', depois: paraLog(produto), descricao: produto.descricao });
		res.json(produto);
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

		const { dados, problemas, confirmar } = await montarProduto(body, antes);
		// Sem a lista de unidades no corpo, mantém as gravadas
		const unidades = await montarUnidades(body.unidades === undefined ? antes.unidades : body.unidades, problemas);
		await conferirSerie(dados, unidades, problemas);
		const precos = montarPrecos(body.precos, problemas);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), problemas });
		if (confirmar) return res.status(409).json({ message: confirmar, confirmar: 'codigo_barras' });
		if (await precosAlterados(codigo, precos) && !await helper.verificarPermissao(PERMISSAO.precos, req.userId)) return semPermissao(res, 'alterar preços de produtos', 'Preços/promoções do produto (009.22)');

		await publico.transaction(async (transaction) => {
			const campos = colunasProduto(dados);
			await executar(`UPDATE cad_prod SET ${campos.map((c) => '`' + CAMPOS[c].coluna + '` = :' + c).join(', ')}, DATA_RECAD = :data WHERE CODIGO = :codigo`, { ...dados, data: hoje(), codigo }, transaction);
			await gravarUnidades(codigo, unidades, transaction);
			if (precos) await gravarPrecos(codigo, precos, transaction, req.userId);
			await sincronizarUnidadeEntrada(codigo, antes.unidades, { transaction, req });
		});
		const depois = await lerProduto(codigo);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: depois.descricao });
		res.json(depois);
	} catch (erro) {
		if (erro && erro.status) return res.status(erro.status).json({ message: erro.message });
		const tabela = referenciaBloqueada(erro);
		if (tabela) return res.status(409).json({ message: `Uma unidade removida ainda é usada na tabela ${tabela} do SAX desktop; mantenha a unidade.` });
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

		await publico.transaction(async (transaction) => {
			for (const produto of produtos) {
				const repl = { codigo: produto.codigo };
				await executar(`DELETE FROM ${PRINCIPAL}.prod_setor WHERE PRODUTO = :codigo AND ESTOQUE = 0`, repl, transaction);
				await servicoPrecos.excluirPrecosProduto(produto.codigo, { transaction });
				for (const tabela of ['unid_prod', 'carac_prod', 'fotos_prod']) {
					await executar(`DELETE FROM ${tabela} WHERE PRODUTO = :codigo`, repl, transaction);
				}
				await executar('DELETE FROM cad_prod WHERE CODIGO = :codigo', repl, transaction);
			}
		});
		for (const produto of produtos) await auditoria.registrar(req, { ...LOG, registroId: produto.codigo, acao: 'E', antes: paraLog(produto), descricao: produto.descricao });
		res.json({ message: `${produtos.length} produto(s) removido(s).` });
	} catch (erro) {
		const tabela = referenciaBloqueada(erro);
		if (tabela) return res.status(409).json({ message: `O produto não pode ser excluído porque ainda é usado na tabela ${tabela} do SAX desktop; inative o cadastro.` });
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

// ---------- Fotos ----------
// Gravadas no próprio banco (fotos_prod.FOTO), como faz o SAX desktop; a de sequência 1 é a principal.

const TAMANHO_MAX_FOTO = 5 * 1024 * 1024;

/** Tipo da imagem pelos primeiros bytes (JPEG, PNG, GIF ou WebP); null quando não é imagem. */
function tipoImagem(buffer) {
	if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
	if (buffer[0] === 0xff && buffer[1] === 0xd8) return 'image/jpeg';
	if (buffer.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
	if (buffer.slice(0, 3).toString('latin1') === 'GIF') return 'image/gif';
	if (buffer.slice(0, 4).toString('latin1') === 'RIFF' && buffer.slice(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
	return null;
}

async function listarFotos(codigo, transaction) {
	return consultar('SELECT CODIGO codigo, SEQ seq, DESCRICAO descricao FROM fotos_prod WHERE PRODUTO = :codigo ORDER BY SEQ', { codigo }, transaction);
}

/** Renumera as fotos (1, 2, 3...) na ordem pedida; a primeira vira a principal. */
async function renumerarFotos(codigo, ordem, transaction) {
	await executar('UPDATE fotos_prod SET SEQ = SEQ + 100000 WHERE PRODUTO = :codigo', { codigo }, transaction);
	for (const [i, id] of ordem.entries()) {
		await executar('UPDATE fotos_prod SET SEQ = :seq WHERE CODIGO = :id AND PRODUTO = :codigo', { seq: i + 1, id, codigo }, transaction);
	}
}

module.exports.fotoArquivo = async function (req, res) {
	try {
		const [foto] = await consultar('SELECT FOTO foto FROM fotos_prod WHERE CODIGO = :id', { id: Number(req.params.codigo) || 0 });
		const tipo = foto && tipoImagem(foto.foto);
		if (!tipo) return res.status(404).end();
		res.writeHead(200, { 'Content-Type': tipo, 'Cache-Control': 'private, max-age=300' });
		res.end(foto.foto);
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
		try {
			if (erroForm) return res.status(422).json({ message: 'A foto deve ter até 5 MB.' });
			if (!arquivo) return res.status(422).json({ message: 'Escolha a foto.' });
			const conteudo = fs.readFileSync(arquivo.filepath);
			if (!tipoImagem(conteudo)) return res.status(422).json({ message: 'O arquivo não é uma imagem JPG, PNG, GIF ou WebP.' });
			const descricao = String(arquivo.originalFilename || 'FOTO').replace(/\.[^.]+$/, '').slice(0, 100);
			await publico.transaction(async (transaction) => {
				const [{ seq }] = await consultar('SELECT COALESCE(MAX(SEQ), 0) + 1 seq FROM fotos_prod WHERE PRODUTO = :codigo', { codigo }, transaction);
				await inserir('INSERT INTO fotos_prod (PRODUTO, SEQ, DESCRICAO, FOTO) VALUES (:codigo, :seq, :descricao, :foto)', { codigo, seq, descricao, foto: conteudo }, transaction);
			});
			await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: { foto: '' }, depois: { foto: descricao }, rotulos: { foto: 'Foto incluída' }, descricao: produto.descricao });
			res.json(await listarFotos(codigo));
		} catch (erro) {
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
			await renumerarFotos(codigo, atuais.filter((f) => f.codigo !== id).map((f) => f.codigo), transaction);
		});
		const [produto] = await consultar('SELECT DESCRICAO descricao FROM cad_prod WHERE CODIGO = :codigo', { codigo });
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: { foto: foto.descricao }, depois: { foto: '' }, rotulos: { foto: 'Foto removida' }, descricao: produto ? produto.descricao : '' });
		res.json(await listarFotos(codigo));
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.tipoImagem = tipoImagem;
// Usados pelo cadastro de grades, que grava os produtos das variações com as mesmas regras
module.exports.interno = { CAMPOS, USOS, consultar, executar, inserir, numero, texto, dataValida, montarUnidades, montarPrecos, gravarUnidades, gravarPrecos, lerProduto, hoje, SEM_DATA, conferirTrocaDeFator };
module.exports.PERMISSAO = PERMISSAO;
module.exports.semPermissao = semPermissao;
