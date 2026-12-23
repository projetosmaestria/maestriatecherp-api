const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { emUso, referenciaBloqueada, PRINCIPAL } = require('../../utils/usos');
const Produto = require('../compra/produto_cadastro');
const servicoPrecos = require('../../services/precos');
const parametros = require('../../utils/parametros_cliente');
const modulosCliente = require('../../utils/modulos_cliente');
const regrasGrade = require('../../services/geral/grade_regras');
const engenharia = require('./grade_engenharia');

/*
 * Cadastro de grades: o modelo (grades) com os dados comuns, as unidades (unid_grade), os preços (grade_tabprecos,
 * margem_grade, descmax_grade), a engenharia (caracteristicas_grade, com_grade, com_serv_grade), as etiquetas
 * (grade_imagem), as fotos (fotos_grade) e as variações. Cada variação é um produto (cad_prod.GRADE) com o valor de cada
 * característica em itens_grade (ex.: COR = AZUL, TAMANHO = M). Tudo é gravado numa transação: o que mudou na grade é
 * copiado para os produtos das variações, como o cadastro de grades do SAX desktop (newsax, Forms And Units/_Shared/
 * u_cadastroGrade.pas, TFRM_CadastroGrade, e u_dm_grade.pas). Regras puras em services/geral/grade_regras.js; engenharia
 * em grade_engenharia.js; fotos, preços por tabela, duplicar e cópias em grade_extras.js.
 *
 * Regras do desktop seguidas (u_cadastroGrade.pas):
 *   - obrigatórios: descrição, grupo e classificação fiscal (validarGrade 7792-7876); ao menos uma unidade; série
 *     (parâmetro CONTR_LOTE_SERIE ≠ 'L') = uma unidade não fracionável (validarUnidades 7937-7993);
 *   - controle de lote/série não muda com lote/série identificado nos produtos (validarGrade 7797-7812);
 *   - grade nova: tipo 8, ativa, usar desconto "Sim", M.P.T. pelo parâmetro MPT_PADRAO (u_dm_grade.pas 1014-1034), uma
 *     unidade UND fracionável 1/1 de entrada e saída (inserirUnidadePadrao 629-652) e só com característica de grade
 *     cadastrada (Grades.pas 1121-1133);
 *   - descrição das variações por TIPO_IDENTIFICACAO e CONFIGURACAO_NOME_PRODUTO (salvarProdutos 9312-9412);
 *   - código de barras vazio da variação = código do produto com 6 dígitos; peso vazio = peso da grade (9526-9543);
 *   - código de barras da unidade automático com GERA_CODBARRAS_UNDPROD_AUT (2448-2459): aqui só nas unidades sem código;
 *   - CARAC_DESCR 'I' na grade nova: as características técnicas vão na descrição da grade (1638-1660);
 *   - inativar a grade inativa as variações (o campo ATIVO é copiado para os produtos).
 * A mais que o desktop: aviso (sem bloquear) de descrição ou referência igual à de outra grade; reativar a grade pergunta
 * se as variações também voltam a ficar ativas.
 */

const { consultar, executar, inserir, numero, texto, montarUnidades, montarPrecos, gravarUnidades, gravarPrecos, hoje, USOS, dataValida, SEM_DATA } = Produto.interno;

// Cadastros > Colaboradores > Configurar Permissões > Cadastros > Produtos > Grades > 300 - Cadastro
const PERMISSAO = { novo: '300.02', alterar: '300.03', excluir: '300.04' };
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; Grades &gt; 300 - Cadastro';
// Aba de preços do desktop: 009.17 (ou 009.22 da web); custos com 009.11; último custo com 009.18
const PERMISSAO_PRECOS = { custos: '009.11', ultimoCusto: '009.18' };

/*
 * Campos da grade: nome -> coluna em grades e em cad_prod (copiados para as variações quando mudam na grade).
 * produto null = só da grade (ou montado por variação: descrição, e-commerce, código de barras).
 */
const CAMPOS = {
	descricao: { grade: 'DESCRICAO', produto: null, tipo: 'texto', max: 150 },
	descr_reduz: { grade: 'DESCR_REDUZ', produto: 'DESCR_REDUZ', tipo: 'texto', max: 60 },
	num_original: { grade: 'NUM_ORIGINAL', produto: 'NUM_ORIGINAL', tipo: 'texto', max: 20 },
	outro_cod: { grade: 'OUTRO_COD', produto: 'OUTRO_COD', tipo: 'texto', max: 20 },
	num_fabricante: { grade: 'NUM_FABRICANTE', produto: null, tipo: 'codigo', max: 20 },
	tipo: { grade: 'TIPO', produto: 'TIPO', tipo: 'inteiro' },
	ativo: { grade: 'ATIVO', produto: null, tipo: 'sn', padrao: 'S' },
	grupo: { grade: 'GRUPO', produto: 'GRUPO', tipo: 'inteiro' },
	subgrupo: { grade: 'SUBGRUPO', produto: 'SUBGRUPO', tipo: 'inteiro' },
	marca: { grade: 'MARCA', produto: 'MARCA', tipo: 'inteiro' },
	categoria: { grade: 'CATEGORIA', produto: 'CATEGORIA', tipo: 'inteiro' },
	class_fiscal: { grade: 'CLASS_FISCAL', produto: 'CLASS_FISCAL', tipo: 'inteiro' },
	origem: { grade: 'ORIGEM', produto: 'ORIGEM', tipo: 'texto', max: 1 },
	ppb: { grade: 'PPB', produto: 'PPB', tipo: 'texto', max: 20 },
	produto_sem_gtin: { grade: 'PRODUTO_SEM_GTIN', produto: 'PRODUTO_SEM_GTIN', tipo: 'sn', padrao: 'N' },
	mov_saldo: { grade: 'MOV_SALDO', produto: 'MOV_SALDO', tipo: 'sn', padrao: 'N' },
	contr_lote_serie: { grade: 'CONTR_LOTE_SERIE', produto: 'CONTR_LOTE_SERIE', tipo: 'sn', padrao: 'N' },
	carac_descr: { grade: 'CARAC_DESCR', produto: 'CARAC_DESCR', tipo: 'lista', opcoes: ['C', 'I', 'N'], padrao: 'N' },
	tipo_identificacao: { grade: 'TIPO_IDENTIFICACAO', produto: null, tipo: 'lista', opcoes: [0, 1, 2], padrao: 0 },
	configuracao_nome_produto: { grade: 'CONFIGURACAO_NOME_PRODUTO', produto: null, tipo: 'texto', max: 255 },
	estoque_min: { grade: 'ESTOQUE_MIN', produto: 'ESTOQUE_MIN', tipo: 'decimal' },
	estoque_max: { grade: 'ESTOQUE_MAX', produto: 'ESTOQUE_MAX', tipo: 'decimal' },
	local_produto: { grade: 'LOCAL_PRODUTO', produto: 'LOCAL_PRODUTO', tipo: 'texto', max: 20 },
	peso: { grade: 'peso', produto: null, tipo: 'decimal' },
	cm_cubico: { grade: 'cm_cubico', produto: 'cm_cubico', tipo: 'decimal' },
	volumes: { grade: 'VOLUMES', produto: 'VOLUMES', tipo: 'decimal' },
	garantia: { grade: 'GARANTIA', produto: 'GARANTIA', tipo: 'inteiro' },
	data_lancamento: { grade: 'DATA_LANCAMENTO', produto: 'DATA_LANCAMENTO', tipo: 'data' },
	nivel: { grade: 'NIVEL', produto: 'NIVEL', tipo: 'texto', max: 1 },
	usar_desc: { grade: 'USAR_DESC', produto: 'USAR_DESC', tipo: 'sn', padrao: 'S' },
	indexado: { grade: 'INDEXADO', produto: 'INDEXADO', tipo: 'sn', padrao: 'N' },
	msg_produto: { grade: 'MSG_PRODUTO', produto: 'MSG_PRODUTO', tipo: 'texto', max: 255 },
	aplicacao: { grade: 'APLICACAO', produto: 'APLICACAO', tipo: 'blob', max: 65000 },
	observacoes: { grade: 'OBSERVACOES1', produto: 'OBSERVACOES1', tipo: 'texto', max: 65000 },
	observacoes2: { grade: 'OBSERVACOES2', produto: 'OBSERVACOES2', tipo: 'texto', max: 65000 },
	observacoes3: { grade: 'OBSERVACOES3', produto: 'OBSERVACOES3', tipo: 'texto', max: 65000 },
	destacar: { grade: 'DESTACAR', produto: 'DESTACAR', tipo: 'sn', padrao: 'N' },
	descricao_ecommerce: { grade: 'DESCRICAO_ECOMMERCE', produto: null, tipo: 'texto', max: 200 },
	descricao_ecommerce_lingua_2: { grade: 'DESCRICAO_ECOMMERCE_LINGUA_2', produto: 'DESCRICAO_ECOMMERCE_LINGUA_2', tipo: 'texto', max: 65000 },
	informacao_html: { grade: 'INFORMACAO_HTML', produto: 'INFORMACAO_HTML', tipo: 'blob', max: 65000 },
	integrar_saxweb: { grade: 'INTEGRAR_SAXWEB', produto: 'INTEGRAR_SAXWEB', tipo: 'sn', padrao: 'N' },
	integrar_corpem: { grade: 'INTEGRAR_CORPEM', produto: 'INTEGRAR_CORPEM', tipo: 'sn', padrao: 'N' },
	integrar_wapstore: { grade: 'INTEGRAR_WAPSTORE', produto: 'INTEGRAR_WAPSTORE', tipo: 'sn', padrao: 'N' },
	integrar_skyhub: { grade: 'INTEGRAR_SKYHUB', produto: 'INTEGRAR_SKYHUB', tipo: 'sn', padrao: 'N' },
	crossdocking_skyhub: { grade: 'CROSSDOCKING_SKYHUB', produto: 'CROSSDOCKING_SKYHUB', tipo: 'inteiro' },
	id_projeto: { grade: 'ID_PROJETO', produto: 'ID_PROJETO', tipo: 'inteiro', projeto: true },
	id_atividade: { grade: 'ID_ATIVIDADE', produto: 'ID_ATIVIDADE', tipo: 'inteiro', projeto: true },
};
const ROTULOS = {
	descricao: 'Descrição', descr_reduz: 'Descrição reduzida', num_original: 'Identificação 1', outro_cod: 'Identificação 2', num_fabricante: 'Código de barras da grade',
	tipo: 'Tipo', ativo: 'Situação', grupo: 'Grupo', subgrupo: 'Subgrupo', marca: 'Marca', categoria: 'Categoria', class_fiscal: 'Classificação fiscal (NCM)',
	origem: 'Origem', ppb: 'PPB', produto_sem_gtin: 'Sem GTIN na NF-e', mov_saldo: 'Movimenta M.P.T. (mercadoria em poder de terceiros)',
	contr_lote_serie: 'Controla lote/série', carac_descr: 'Características técnicas na descrição', tipo_identificacao: 'Onde gravar a descrição montada',
	configuracao_nome_produto: 'Modelo da descrição dos produtos', estoque_min: 'Estoque mínimo', estoque_max: 'Estoque máximo', local_produto: 'Local do produto',
	peso: 'Peso (kg)', cm_cubico: 'Volume (cm³)', volumes: 'Volumes', garantia: 'Garantia (meses)', data_lancamento: 'Data de lançamento',
	nivel: 'Nível', usar_desc: 'Usar desconto máximo', indexado: 'Indexado', msg_produto: 'Mensagem ao vender', aplicacao: 'Informações',
	observacoes: 'Observação 1', observacoes2: 'Observação 2', observacoes3: 'Observação 3', destacar: 'Destacar no site',
	descricao_ecommerce: 'Descrição para e-commerce', descricao_ecommerce_lingua_2: 'Descrição para e-commerce (2ª língua)', informacao_html: 'Informações (HTML)',
	integrar_saxweb: 'Integrar com o MaestriaTech (loja)', integrar_corpem: 'Integrar com a CorpEM', integrar_wapstore: 'Integrar com a Wapstore',
	integrar_skyhub: 'Integrar com a Skyhub', crossdocking_skyhub: 'Crossdocking Skyhub (dias)', id_projeto: 'Projeto', id_atividade: 'Atividade do projeto',
	custo_medio: 'Custo médio', ult_custo: 'Último custo', unidades: 'Unidades', precos: 'Preços', variacoes: 'Variações', etiquetas: 'Etiquetas',
};
const LOG = { tabela: 'grades', entidade: 'Grade de produtos', rotulos: ROTULOS };
const logCom = (...grades) => ({ ...LOG, rotulos: { ...ROTULOS, ...engenharia.rotulosLog(...grades.map((g) => g && g.engenharia)) } });
const { TIPOS } = require('../../utils/produto_tipos');
const CARAC_DESCR = { C: 'Durante a inclusão do produto', I: 'Apenas nas impressões', N: 'Não incluir' };
const SIM_NAO = { S: 'Sim', N: 'Não' };
// Campos que entram na descrição montada das variações: mudou um deles, as descrições são refeitas
const CAMPOS_DESCRICAO = ['descricao', 'descr_reduz', 'grupo', 'subgrupo', 'configuracao_nome_produto', 'tipo_identificacao', 'descricao_ecommerce', 'num_original', 'outro_cod'];

// Texto para os campos blob do desktop (gravados em latin1, como o SAX desktop)
const paraLatin1 = (valor) => Buffer.from(String(valor || '').replace(/[^\x00-\xFF]/g, '?'), 'latin1');

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} grades.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

// ---------- Leitura ----------

const ORDENACOES = { codigo: 'g.CODIGO', descricao: 'TRIM(g.DESCRICAO)', num_original: 'g.NUM_ORIGINAL', grupo_nome: 'gr.NOME', marca_nome: 'm.DESCRICAO', qtd_variacoes: 'qtd_variacoes', qtd_ativas: 'qtd_ativas', preco: 'preco', ativo: 'g.ATIVO' };

/*
 * GET /grade — listagem de Cadastros > Produtos > Grades: busca (texto), situação, grupo e marca; filtro avançado
 * (avancado, JSON validado pelo catálogo de grade_filtros.js; 422 se inválido), contagem do painel (somente_total=1)
 * e colunas escolhidas na grid (colunas=a,b; as que não estão no SELECT base voltam como col_<chave>).
 */
module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		const where = [];
		let repl = {};
		const busca = texto(q.texto);
		if (busca) {
			busca.replace(/"/g, '').split(/\s+/).filter(Boolean).slice(0, 8).forEach((palavra, i) => {
				repl['t' + i] = `%${palavra}%`;
				const porCodigo = /^\d+$/.test(palavra) ? ` OR g.CODIGO = :c${i}` : '';
				if (porCodigo) repl['c' + i] = Number(helper.verificarDecodificarPk(palavra));
				where.push(`(g.DESCRICAO LIKE :t${i} OR g.DESCR_REDUZ LIKE :t${i} OR g.NUM_ORIGINAL LIKE :t${i} OR g.OUTRO_COD LIKE :t${i} OR m.DESCRICAO LIKE :t${i}${porCodigo})`);
			});
		}
		if (['S', 'N'].includes(q.ativo)) { where.push('g.ATIVO = :ativo'); repl.ativo = q.ativo; }
		for (const campo of ['grupo', 'marca']) {
			if (q[campo] !== undefined && q[campo] !== '') { where.push(`g.${campo.toUpperCase()} = :${campo}`); repl[campo] = Number(q[campo]) || 0; }
		}

		const filtros = require('./grade_filtros');
		if (q.avancado) {
			const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
			try {
				const avancado = compilar(q.avancado, await filtros.camposCompletos(req), { permitido: await filtros.permitido(req) });
				if (avancado.sql) {
					where.push(avancado.sql);
					repl = { ...repl, ...avancado.repl };
				}
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}
		const sqlWhere = where.length ? ' WHERE ' + where.join(' AND ') : '';
		const de = 'FROM grades g LEFT JOIN cad_pgru gr ON gr.CODIGO = g.GRUPO LEFT JOIN subgrupos s ON s.COD_GRUPO = g.GRUPO AND s.CODIGO = g.SUBGRUPO LEFT JOIN cad_pmar m ON m.CODIGO = g.MARCA AND g.MARCA <> 0';
		const [{ total }] = await consultar(`SELECT COUNT(*) total ${de}${sqlWhere}`, repl);
		if (q.somente_total === '1') return res.json({ total });

		const colunasGrid = require('../../utils/colunas_grid');
		const catalogo = q.colunas ? await filtros.colunasCompletas(req) : {};
		const colunas = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, await filtros.permitido(req)) : [];
		let order = 'TRIM(g.DESCRICAO) ASC, g.CODIGO';
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			const expressao = pedida && (ORDENACOES[pedida.campo] || colunasGrid.ordemDa(catalogo, colunas, pedida.campo));
			if (expressao) order = `${expressao} ${String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC'}, g.CODIGO`;
		} catch (e) { /* ordem inválida: usa a padrão */ }
		let limite = '';
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		if (limit > 0) {
			limite = ' LIMIT :limit OFFSET :offset';
			repl.limit = limit;
			repl.offset = Math.max(parseInt(q.offset, 10) || 0, 0);
		}
		const data = await consultar(`
			SELECT g.CODIGO codigo, g.DESCRICAO descricao, g.NUM_ORIGINAL num_original, g.ATIVO ativo, g.TIPO tipo,
				gr.NOME grupo_nome, s.DESCRICAO subgrupo_nome, m.DESCRICAO marca_nome,
				(SELECT COUNT(*) FROM cad_prod p WHERE p.GRADE = g.CODIGO) qtd_variacoes,
				(SELECT COUNT(*) FROM cad_prod p WHERE p.GRADE = g.CODIGO AND p.ATIVO = 'S') qtd_ativas,
				(SELECT GROUP_CONCAT(DISTINCT c.DESCRICAO ORDER BY c.ORDEM, c.DESCRICAO SEPARATOR ' x ') FROM itens_grade i JOIN carac_grade c ON c.CODIGO = i.CARAC WHERE i.GRADE = g.CODIGO) eixos,
				(SELECT t.PRECO FROM grade_tabprecos t JOIN tab_precos tp ON tp.CODIGO = t.TABELA AND tp.PADRAO = 'S' WHERE t.GRADE = g.CODIGO LIMIT 1) preco
				${colunasGrid.selectExtra(catalogo, colunas)}
			${de}${sqlWhere} ORDER BY ${order}${limite}`, repl);
		res.json({ total, data });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

/**
 * Dados da grade nova a partir de uma existente (Duplicar): os campos da grade com " - COPIA" na descrição, as
 * unidades sem código de barras, os preços, a engenharia, as etiquetas e as variações (sem os produtos, que são
 * criados ao gravar). Não vêm: códigos de integração, datas, custos e último fornecedor.
 */
async function dadosParaCopia(origem) {
	const g = await lerGrade(origem);
	if (!g) return null;
	const iniciais = {};
	for (const nome of Object.keys(CAMPOS)) iniciais[nome] = g[nome];
	Object.assign(iniciais, {
		descricao: `${String(g.descricao || '').trim()} - COPIA`.slice(0, 150),
		descr_reduz: String(g.descr_reduz || '').trim() ? `${String(g.descr_reduz).trim()} - COPIA`.slice(0, 60) : g.descr_reduz,
		num_fabricante: '', data_lancamento: hoje(), copia_de: g.codigo,
		grupo_nome: g.grupo_nome, grupo_nome_reduzido: g.grupo_nome_reduzido, marca_nome: g.marca_nome, ncm: g.ncm, class_fiscal_descricao: g.class_fiscal_descricao,
		eixos: g.eixos,
		variacoes: (g.variacoes || []).map((v) => ({ produto: null, descricao: '', num_fabricante: '', peso: v.peso, ativo: v.ativo, estoque: null, valores: v.valores })),
	});
	delete iniciais.wapstore_id;
	const sem = (lista, campos) => (lista || []).map((l) => { const c = { ...l }; campos.forEach((k) => delete c[k]); return c; });
	const eng = g.engenharia || {};
	return {
		iniciais,
		copia_de: { codigo: g.codigo, descricao: g.descricao },
		unidades: sem(g.unidades, ['codigo', 'codigo_barras']),
		precos_copia: (g.precos || []).filter((p) => Number(p.preco) > 0 || Number(p.promocao) > 0)
			.map((p) => ({ tabela: p.tabela, tabela_nome: p.tabela_nome, preco: Number(p.preco) || 0, promocao: Number(p.promocao) || 0, valid_prom: p.valid_prom || null })),
		engenharia: {
			caracteristicas_tecnicas: sem(eng.caracteristicas_tecnicas, ['id']), estrutura: sem(eng.estrutura, ['id']), servicos: sem(eng.servicos, ['id']),
			custo_engenharia: eng.custo_engenharia ?? null,
		},
		etiquetas: g.etiquetas || [],
		marcadores: regrasGrade.marcadores(g.eixos),
	};
}

async function lerGrade(codigo, transaction) {
	const colunas = Object.entries(CAMPOS).map(([nome, c]) => `g.\`${c.grade}\` \`${nome}\``).join(', ');
	const [grade] = await consultar(`
		SELECT g.CODIGO codigo, ${colunas}, g.DATA_CADASTRO data_cadastro, g.DATA_RECADASTRO data_recadastro,
			g.CUSTO_MEDIO custo_medio, g.ULT_CUSTO ult_custo, g.ULT_FORNECEDOR ult_fornecedor, g.WAPSTORE_ID wapstore_id,
			gr.NOME grupo_nome, gr.NOME_REDUZIDO grupo_nome_reduzido, s.DESCRICAO subgrupo_nome, s.DESCRICAO_REDUZIDA subgrupo_descricao_reduzida,
			m.DESCRICAO marca_nome, c.DESCRICAO categoria_nome, cf.NCM ncm, cf.DESCRICAO class_fiscal_descricao,
			TRIM(f.RAZAO_SOCIAL) ult_fornecedor_nome
		FROM grades g
		LEFT JOIN cad_pgru gr ON gr.CODIGO = g.GRUPO
		LEFT JOIN subgrupos s ON s.COD_GRUPO = g.GRUPO AND s.CODIGO = g.SUBGRUPO
		LEFT JOIN cad_pmar m ON m.CODIGO = g.MARCA AND g.MARCA <> 0
		LEFT JOIN cad_categ c ON c.CODIGO = g.CATEGORIA AND g.CATEGORIA <> 0
		LEFT JOIN class_fiscal cf ON cf.CODIGO = g.CLASS_FISCAL
		LEFT JOIN cad_forn f ON f.CODIGO = g.ULT_FORNECEDOR AND g.ULT_FORNECEDOR <> 0
		WHERE g.CODIGO = :codigo`, { codigo }, transaction);
	if (!grade) return null;
	for (const campo of ['observacoes', 'observacoes2', 'observacoes3', 'aplicacao', 'informacao_html', 'descricao_ecommerce_lingua_2']) {
		if (Buffer.isBuffer(grade[campo])) grade[campo] = grade[campo].toString('latin1');
		if (grade[campo] === null || grade[campo] === undefined) grade[campo] = '';
	}
	for (const campo of ['data_lancamento', 'data_cadastro', 'data_recadastro']) if (!dataValida(grade[campo])) grade[campo] = null;
	grade.nivel = texto(grade.nivel);
	grade.tipo_identificacao = Number(grade.tipo_identificacao) || 0;
	grade.unidades = await consultar(`
		SELECT u.CODIGO codigo, u.ITEM item, u.CODUNID codunid, u.SIGLA sigla, u.DESCRICAO descricao, u.FRACIONAVEL fracionavel,
			u.FATOR_QTDE fator_qtde, u.FATOR_VAL fator_val, u.PADR_ENT padr_ent, u.PADR_SAI padr_sai, u.CODIGO_BARRAS codigo_barras
		FROM unid_grade u WHERE u.GRADE = :codigo ORDER BY u.ITEM`, { codigo }, transaction);
	grade.precos = await consultar(`
		SELECT tp.CODIGO tabela, tp.DESCRICAO tabela_nome, tp.PADRAO padrao, t.CODIGO codigo, t.PRECO preco, t.PROMOCAO promocao, t.VALID_PROM valid_prom,
			t.LBV lbv, t.PROMOCIONAL_MARCADO promocional, t.PERC_MARGEM_ADICIONAL_VENDA margem_adicional, t.AJUSTE_PELO_CUSTO_MEDIO ajuste_custo
		FROM tab_precos tp
		LEFT JOIN grade_tabprecos t ON t.TABELA = tp.CODIGO AND t.GRADE = :codigo AND t.LIG_PROD_REFERENCIA = 0
		WHERE tp.ATIVO = 'S' OR t.CODIGO IS NOT NULL
		ORDER BY tp.PADRAO = 'S' DESC, tp.DESCRICAO`, { codigo }, transaction);
	grade.precos.forEach((p) => { if (!dataValida(p.valid_prom)) p.valid_prom = null; });
	const descontos = await consultar(`SELECT d.TABELA tabela, TRIM(u.SIGLA) sigla, d.PERC perc FROM descmax_grade d
		LEFT JOIN unid_grade u ON u.GRADE = d.GRADE AND u.ITEM = d.UNIDADE WHERE d.GRADE = :codigo AND d.LIG_COD_REFERENCIA = 0 AND d.PERC > 0 ORDER BY d.TABELA, d.UNIDADE`, { codigo }, transaction);
	grade.precos.forEach((p) => { p.descontos = descontos.filter((d) => Number(d.tabela) === Number(p.tabela)).map((d) => `${d.sigla || '?'} ${Number(d.perc).toFixed(2).replace('.', ',')}%`).join(', '); });
	// Variações: os produtos da grade com o valor de cada característica
	const itens = await consultar(`
		SELECT i.PRODUTO produto, i.CARAC carac, i.VALOR valor, c.DESCRICAO carac_nome, c.ORDEM ordem
		FROM itens_grade i LEFT JOIN carac_grade c ON c.CODIGO = i.CARAC WHERE i.GRADE = :codigo`, { codigo }, transaction);
	const produtos = await consultar(`
		SELECT p.CODIGO produto, p.DESCRICAO descricao, p.NUM_FABRICANTE num_fabricante, p.peso peso, p.ATIVO ativo,
			p.NUM_ORIGINAL num_original, p.OUTRO_COD outro_cod,
			(SELECT SUM(e.ESTOQUE) FROM ${PRINCIPAL}.prod_setor e WHERE e.PRODUTO = p.CODIGO) estoque
		FROM cad_prod p WHERE p.GRADE = :codigo ORDER BY p.CODIGO`, { codigo }, transaction);
	const eixos = [];
	itens.forEach((i) => { if (!eixos.some((e) => e.carac === i.carac)) eixos.push({ carac: i.carac, descricao: i.carac_nome || `Característica ${i.carac}`, ordem: i.ordem }); });
	eixos.sort((a, b) => (a.ordem ?? 9999) - (b.ordem ?? 9999) || String(a.descricao).localeCompare(String(b.descricao)));
	grade.eixos = eixos;
	const valoresDe = new Map();
	itens.forEach((i) => { if (!valoresDe.has(i.produto)) valoresDe.set(i.produto, {}); valoresDe.get(i.produto)[i.carac] = i.valor; });
	grade.variacoes = produtos.map((p) => ({ ...p, peso: p.peso === null ? null : Number(p.peso), valores: valoresDe.get(p.produto) || {} }));
	grade.engenharia = await engenharia.ler(codigo, transaction);
	grade.etiquetas = await consultar(`SELECT gi.IMAGEM_ID imagem, gi.SEQUENCIA sequencia, TRIM(i.DESCRICAO) descricao
		FROM grade_imagem gi LEFT JOIN imagem i ON i.ID = gi.IMAGEM_ID WHERE gi.GRADE_ID = :codigo ORDER BY gi.SEQUENCIA, gi.ID`, { codigo }, transaction);
	return grade;
}

/** Parâmetros que a tela de grades usa (rótulos, valores iniciais, regras). */
async function regrasTela() {
	const s = await parametros.sistema().catch(() => ({})) || {};
	const sim = (v) => String(v || '').trim().toUpperCase() === 'S';
	const [niveis, caracteristicas] = await Promise.all([
		consultar("SELECT TRIM(SIGLA) sigla, TRIM(COALESCE(DESCRICAO, '')) descricao, COALESCE(ATIVO, 'S') ativo FROM niveis WHERE TRIM(COALESCE(SIGLA, '')) <> '' ORDER BY SIGLA").catch(() => []),
		consultar('SELECT COUNT(*) qtd FROM carac_grade'),
	]);
	return {
		rotulo_identificacao_1: texto(s.DESCRICAO_IDENTIFICACAO_1) || 'Identificação 1',
		rotulo_identificacao_2: texto(s.DESCRICAO_IDENTIFICACAO_2) || 'Identificação 2',
		tipo_identificacao_padrao: regrasGrade.tipoIdentificacaoPadrao(s.COMPOSICAO_DESCRICAO_PROD_GRADE),
		mov_saldo_padrao: sim(s.MPT_PADRAO) ? 'S' : 'N',
		codigo_barras_automatico: sim(s.GERA_CODBARRAS_UNDPROD_AUT),
		qtde_carac_bar: Number(s.QTDE_CARAC_BAR) || 0,
		serie_unica_unidade: !!s.CONTR_LOTE_SERIE && String(s.CONTR_LOTE_SERIE).toUpperCase() !== 'L',
		niveis: niveis.map((n) => ({ sigla: String(n.sigla).charAt(0).toUpperCase(), descricao: n.descricao, ativo: n.ativo === 'N' ? 'N' : 'S' })),
		tem_caracteristicas: Number(caracteristicas[0].qtd) > 0,
		recurso_projeto: await modulosCliente.ativo('projeto').catch(() => false),
		tipos_identificacao: regrasGrade.TIPOS_IDENTIFICACAO,
	};
}

/** Unidade inicial da grade nova: UND (ou UN) fracionável, fator 1, entrada e saída (inserirUnidadePadrao). */
async function unidadeInicial() {
	const [u] = await consultar("SELECT CODIGO codunid, TRIM(SIGLA) sigla, TRIM(DESCRICAO) descricao FROM cad_unid WHERE TRIM(SIGLA) IN ('UND', 'UN') ORDER BY TRIM(SIGLA) = 'UND' DESC LIMIT 1");
	return u ? [{ codigo: 0, item: 1, ...u, fracionavel: 'S', fator_qtde: 1, fator_val: 1, padr_ent: 'S', padr_sai: 'S', codigo_barras: '' }] : [];
}

module.exports.read = async function (req, res) {
	try {
		const [regras, podePrecos, verCustos, ultimoCusto] = await Promise.all([
			regrasTela(),
			require('../compra/produto_precos').interno.permissoes(req).then((p) => p.alterar),
			helper.verificarPermissao(PERMISSAO_PRECOS.custos, req.userId),
			helper.verificarPermissao(PERMISSAO_PRECOS.ultimoCusto, req.userId),
		]);
		// Setores ativos: lista do "Local do produto" (o desktop grava o nome do setor)
		const setores = await require('../compra/produto_estrutura').interno.setoresAtivos();
		const extras = { regras, setores, pode_precos: !!podePrecos, ver_custos: !!verCustos, pode_ultimo_custo: !!ultimoCusto };
		if (req.params.id === 'novo') {
			// Valores iniciais da grade nova, como o desktop (u_dm_grade.pas QueryGradeNewRecord + inserirUnidadePadrao)
			const precos = await consultar("SELECT CODIGO tabela, DESCRICAO tabela_nome, PADRAO padrao FROM tab_precos WHERE ATIVO = 'S' ORDER BY PADRAO = 'S' DESC, DESCRICAO");
			// Duplicar grade (?copiar=<código>): a grade nova já vem preenchida com os dados da original, para o usuário
			// revisar antes de gravar (nada é gravado aqui)
			if (req.query.copiar) {
				const copia = await dadosParaCopia(Number(helper.verificarDecodificarPk(req.query.copiar)) || 0);
				if (!copia) return res.status(404).json({ message: 'Grade a duplicar não encontrada.' });
				if (!verCustos) {
					copia.engenharia.estrutura.forEach((l) => Object.assign(l, { custo_medio: null, total_custo_medio: null, ult_custo: null, total_ult_custo: null }));
					copia.engenharia.servicos.forEach((x) => Object.assign(x, { custo_medio: null, total: null }));
					copia.engenharia.custo_engenharia = null;
					copia.custos_ocultos = true;
				}
				return res.json({ ...extras, precos, ...copia });
			}
			return res.json({
				...extras, precos, unidades: await unidadeInicial(),
				iniciais: { tipo: 8, ativo: 'S', usar_desc: 'S', mov_saldo: regras.mov_saldo_padrao, tipo_identificacao: regras.tipo_identificacao_padrao, carac_descr: 'N', origem: '0', data_lancamento: hoje() },
				engenharia: { caracteristicas_tecnicas: await engenharia.lerCaracteristicas(0), estrutura: [], servicos: [], custo_engenharia: 0 },
				marcadores: regrasGrade.marcadores([]),
			});
		}
		const grade = await lerGrade(Number(helper.verificarDecodificarPk(req.params.id)) || 0);
		if (!grade) return res.status(404).json({ message: 'Grade não encontrada.' });
		const extrasGrade = require('./grade_extras').interno;
		Object.assign(grade, extras, { marcadores: regrasGrade.marcadores(grade.eixos), fotos: await extrasGrade.listarFotos(grade.codigo), fotos_situacao: await extrasGrade.situacaoFotos() });
		if (!verCustos) {
			grade.custo_medio = null;
			grade.ult_custo = null;
			grade.precos.forEach((p) => { p.lbv = null; });
			grade.engenharia.estrutura.forEach((l) => Object.assign(l, { custo_medio: null, total_custo_medio: null, ult_custo: null, total_ult_custo: null }));
			grade.engenharia.servicos.forEach((s) => Object.assign(s, { custo_medio: null, total: null }));
			grade.engenharia.custo_engenharia = null;
			grade.custos_ocultos = true;
		}
		res.json(grade);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

// ---------- Validação ----------

async function existe(sql, repl, transaction) {
	return (await consultar(sql, repl, transaction)).length > 0;
}

/**
 * Monta as colunas da grade a partir do corpo, listando todos os problemas. Na alteração, campo que não veio no corpo
 * mantém o gravado. Confirmações (409) em `confirmar` ({ chave, titulo, mensagem }), aceitas com confirmar_<chave>.
 */
async function montarGrade(body, atual, regras) {
	const dados = {};
	const problemas = [];
	let confirmar = null;
	for (const [nome, c] of Object.entries(CAMPOS)) {
		let valor = body[nome] === undefined && atual ? atual[nome] : body[nome];
		if (c.projeto && !regras.recurso_projeto) valor = atual ? atual[nome] : 0;
		if (c.tipo === 'texto' || c.tipo === 'blob' || c.tipo === 'codigo') {
			let v = texto(valor);
			if (c.tipo === 'codigo') v = v.toUpperCase();
			if (v.length > c.max) problemas.push(`${ROTULOS[nome]}: até ${c.max} caracteres`);
			dados[nome] = v;
		} else if (c.tipo === 'sn') {
			dados[nome] = ['S', 'N'].includes(valor) ? valor : c.padrao;
		} else if (c.tipo === 'lista') {
			const v = typeof c.padrao === 'number' ? Number(valor) : valor;
			dados[nome] = c.opcoes.includes(v) ? v : c.padrao;
		} else if (c.tipo === 'data') {
			const d = texto(valor).slice(0, 10);
			if (d && !dataValida(d)) problemas.push(`${ROTULOS[nome]}: data inválida`);
			dados[nome] = dataValida(d) ? d : (atual && dataValida(atual[nome]) ? atual[nome] : hoje());
		} else {
			const n = valor === null || valor === undefined || valor === '' ? 0 : numero(valor);
			if (Number.isNaN(n) || n < 0) problemas.push(`${ROTULOS[nome]}: valor inválido`);
			dados[nome] = c.tipo === 'inteiro' ? Math.trunc(n || 0) : (n || 0);
		}
	}
	if (!dados.descricao) problemas.push('Informe a descrição');
	if (body.tipo === '' || body.tipo === null || (body.tipo === undefined && !atual) || TIPOS[dados.tipo] === undefined) problemas.push('Informe o tipo dos produtos');
	if (!dados.grupo) problemas.push('Informe o grupo');
	else if (!await existe('SELECT 1 FROM cad_pgru WHERE CODIGO = :grupo', dados)) problemas.push(`Grupo ${dados.grupo} não encontrado`);
	if (dados.subgrupo && !await existe('SELECT 1 FROM subgrupos WHERE COD_GRUPO = :grupo AND CODIGO = :subgrupo', dados)) problemas.push(`O subgrupo ${dados.subgrupo} não pertence ao grupo informado`);
	if (dados.marca && !await existe('SELECT 1 FROM cad_pmar WHERE CODIGO = :marca', dados)) problemas.push(`Marca ${dados.marca} não encontrada`);
	if (dados.categoria && !await existe('SELECT 1 FROM cad_categ WHERE CODIGO = :categoria', dados)) problemas.push(`Categoria ${dados.categoria} não encontrada`);
	if (!dados.class_fiscal) problemas.push('Informe a classificação fiscal (NCM)');
	else if (!await existe('SELECT 1 FROM class_fiscal WHERE CODIGO = :class_fiscal', dados)) problemas.push(`Classificação fiscal ${dados.class_fiscal} não encontrada`);
	if (!/^[0-8]$/.test(dados.origem || '0')) problemas.push('Origem: informe um código de 0 a 8');
	if (!dados.origem) dados.origem = '0';
	if (dados.estoque_max && dados.estoque_min > dados.estoque_max) problemas.push('O estoque mínimo é maior que o máximo');
	if (dados.crossdocking_skyhub > 999) problemas.push(`${ROTULOS.crossdocking_skyhub}: até 999`);
	// Local do produto: o nome de um setor ativo (como o cadastro de produtos); o gravado continua valendo
	if (dados.local_produto && (!atual || texto(atual.local_produto) !== dados.local_produto)
		&& !await existe(`SELECT 1 FROM ${PRINCIPAL}.setores WHERE ATIVO = 'S' AND TRIM(NOME) = :local_produto`, dados)) {
		problemas.push(`${ROTULOS.local_produto}: escolha um setor ativo da lista`);
	}
	// Nível: opcional na grade (o desktop tirou a obrigatoriedade); informado, um nível ativo (o gravado continua valendo)
	dados.nivel = dados.nivel.toUpperCase();
	if (dados.nivel && !regras.niveis.some((n) => n.sigla === dados.nivel && n.ativo === 'S') && !(atual && texto(atual.nivel).toUpperCase() === dados.nivel)) {
		problemas.push(`Nível ${dados.nivel}: não é um nível ativo (Produtos > Níveis)`);
	}
	if (regras.recurso_projeto && dados.id_atividade && !dados.id_projeto) problemas.push('Escolha o projeto da atividade');
	// Controle de lote/série: não muda com lote/série identificado nos produtos da grade (validarGrade)
	if (atual && atual.contr_lote_serie !== dados.contr_lote_serie
		&& await existe("SELECT 1 FROM lotes_series WHERE PRODUTO IN (SELECT CODIGO FROM cad_prod WHERE GRADE = :grade) AND (LOTE <> '' OR SERIE <> '') LIMIT 1", { grade: atual.codigo })) {
		problemas.push('Não é possível alterar o controle de lote/série de uma grade com produtos que já têm lançamentos de lote ou série');
	}
	// Descrição ou referência iguais às de outra grade: avisa e pergunta (sem diferenciar maiúsculas de minúsculas)
	if (!problemas.length && body.confirmar_duplicidade !== true) {
		const codigo = atual ? atual.codigo : 0;
		const mudouDesc = !atual || regrasGrade.chaveTexto(atual.descricao) !== regrasGrade.chaveTexto(dados.descricao);
		const mudouRef = dados.num_original && (!atual || regrasGrade.chaveTexto(atual.num_original) !== regrasGrade.chaveTexto(dados.num_original));
		const repetidas = [];
		if (mudouDesc) {
			const [g] = await consultar('SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM grades WHERE UPPER(TRIM(DESCRICAO)) = UPPER(:d) AND CODIGO <> :codigo LIMIT 1', { d: dados.descricao, codigo });
			if (g) repetidas.push(`a descrição "${dados.descricao}" já é usada na grade ${g.codigo} - ${g.descricao}`);
		}
		if (mudouRef) {
			const [g] = await consultar('SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM grades WHERE UPPER(TRIM(NUM_ORIGINAL)) = UPPER(:r) AND CODIGO <> :codigo LIMIT 1', { r: dados.num_original, codigo });
			if (g) repetidas.push(`a ${regras.rotulo_identificacao_1.toLowerCase()} "${dados.num_original}" já é usada na grade ${g.codigo} - ${g.descricao}`);
		}
		if (repetidas.length) confirmar = { chave: 'duplicidade', titulo: 'Grade parecida com outra', mensagem: `Atenção: ${repetidas.join(' e ')}. Deseja gravar assim mesmo?` };
	}
	return { dados, problemas, confirmar };
}

/**
 * Unidades: as regras do cadastro de produtos (montarUnidades) e a da série (parâmetro CONTR_LOTE_SERIE ≠ 'L': uma
 * unidade, não fracionável).
 */
async function montarUnidadesGrade(lista, dados, regras, problemas) {
	const unidades = await montarUnidades(lista, problemas);
	if (dados.contr_lote_serie === 'S' && regras.serie_unica_unidade && unidades.length) {
		if (unidades.length > 1) problemas.push('Uma grade com controle de série não pode ter mais de uma unidade de medida');
		else if (unidades[0].fracionavel === 'S') problemas.push('Uma grade com controle de série não pode ter unidade de medida fracionável');
	}
	return unidades;
}

/** Variações: cada uma com um valor por eixo, sem combinação repetida, com código de barras único e peso opcional. */
async function montarVariacoes(body, codigoGrade, problemas) {
	const eixos = (Array.isArray(body.eixos) ? body.eixos : []).map(Number).filter(Boolean);
	if (!eixos.length) problemas.push('Escolha ao menos uma característica (ex.: cor, tamanho)');
	const caracs = eixos.length ? await consultar('SELECT CODIGO codigo, TRIM(DESCRICAO) descricao, TRIM(COALESCE(DESCRICAO_REDUZIDA, \'\')) descricao_reduzida FROM carac_grade WHERE CODIGO IN (:eixos)', { eixos }) : [];
	eixos.filter((e) => !caracs.some((c) => c.codigo === e)).forEach((e) => problemas.push(`Característica ${e} não encontrada`));
	const valoresValidos = eixos.length ? await consultar('SELECT CARAC carac, VALOR valor, TRIM(COALESCE(VALOR_REDUZIDO, \'\')) valor_reduzido FROM itens_carac WHERE CARAC IN (:eixos)', { eixos }) : [];

	const lista = Array.isArray(body.variacoes) ? body.variacoes : [];
	if (!lista.length) problemas.push('Gere ao menos uma variação');
	const vistas = new Set();
	const variacoes = [];
	for (const [i, v] of lista.entries()) {
		const valores = {};
		const detalhes = [];
		for (const e of eixos) {
			// O valor é gravado como está na característica (sem diferenciar maiúsculas de minúsculas ao conferir)
			const digitado = texto(v.valores && v.valores[e]);
			const valido = valoresValidos.find((x) => x.carac === e && String(x.valor).trim().toUpperCase() === digitado.toUpperCase());
			const valor = valido ? String(valido.valor).trim() : digitado;
			const carac = caracs.find((c) => c.codigo === e);
			if (!valor) problemas.push(`Variação ${i + 1}: informe ${carac ? carac.descricao : 'o valor'}`);
			else if (!valido) problemas.push(`Variação ${i + 1}: o valor ${valor} não existe em ${carac ? carac.descricao : 'a característica'}`);
			valores[e] = valor;
			detalhes.push({ descricao: carac ? carac.descricao : '', descricao_reduzida: carac ? carac.descricao_reduzida : '', valor, valor_reduzido: valido ? valido.valor_reduzido : '' });
		}
		const chave = eixos.map((e) => valores[e]).join(' / ');
		if (vistas.has(chave.toUpperCase())) problemas.push(`Variação repetida: ${chave}`);
		vistas.add(chave.toUpperCase());
		const barras = texto(v.num_fabricante).toUpperCase();
		if (barras.length > 80) problemas.push(`Variação ${chave}: código de barras com até 80 caracteres`);
		const pesoTexto = v.peso === null || v.peso === undefined ? '' : String(v.peso).trim();
		const peso = pesoTexto === '' ? null : numero(pesoTexto);
		if (peso !== null && (Number.isNaN(peso) || peso < 0 || peso > 999999)) problemas.push(`Variação ${chave}: peso inválido`);
		variacoes.push({ produto: Number(v.produto) || 0, valores, detalhes, chave, num_fabricante: barras, peso, ativo: v.ativo === 'N' ? 'N' : 'S' });
	}
	// Código de barras: único entre as variações e sem repetir o de outro produto (os repetidos antigos ficam)
	const barras = variacoes.filter((v) => v.num_fabricante);
	barras.forEach((v, i) => { if (barras.findIndex((x) => x.num_fabricante === v.num_fabricante) !== i) problemas.push(`Código de barras ${v.num_fabricante} repetido nas variações`); });
	for (const v of barras) {
		const [outro] = await consultar('SELECT CODIGO codigo, DESCRICAO descricao, NUM_FABRICANTE num FROM cad_prod WHERE NUM_FABRICANTE = :num AND CODIGO <> :produto AND (GRADE <> :grade OR :grade = 0) LIMIT 1', { num: v.num_fabricante, produto: v.produto, grade: codigoGrade || 0 });
		const [antigo] = v.produto ? await consultar('SELECT NUM_FABRICANTE num FROM cad_prod WHERE CODIGO = :produto', v) : [null];
		if (outro && (!antigo || antigo.num !== v.num_fabricante)) problemas.push(`O código de barras ${v.num_fabricante} já é usado no produto ${outro.codigo} - ${outro.descricao}`);
	}
	return { eixos, caracs, variacoes };
}

/** Etiquetas (grade_imagem): códigos das imagens na ordem; ausente = mantém. */
async function montarEtiquetas(lista, atuais, problemas) {
	if (!Array.isArray(lista)) return { etiquetas: null, mudou: false };
	const ids = [...new Set(lista.map((x) => Number(x && typeof x === 'object' ? x.imagem : x) || 0).filter(Boolean))];
	if (ids.length) {
		const achadas = await consultar('SELECT ID id FROM imagem WHERE ID IN (:ids)', { ids });
		ids.filter((id) => !achadas.some((a) => Number(a.id) === id)).forEach((id) => problemas.push(`Etiqueta ${id} não encontrada (Produtos > Etiquetas do produto)`));
	}
	return { etiquetas: ids, mudou: ids.join(',') !== atuais.map((a) => Number(a.imagem)).join(',') };
}

// ---------- Gravação ----------

/** Colunas da grade para o INSERT/UPDATE (blob em latin1; projeto e atividade vazios como nulos, como o desktop). */
function valoresGrade(dados) {
	const v = { ...dados };
	Object.entries(CAMPOS).forEach(([nome, c]) => { if (c.tipo === 'blob') v[nome] = paraLatin1(v[nome]); });
	for (const campo of ['id_projeto', 'id_atividade', 'crossdocking_skyhub']) if (!v[campo]) v[campo] = null;
	return v;
}

async function gravarGrade(codigo, dados, transaction) {
	const campos = Object.keys(CAMPOS);
	if (codigo) {
		await executar(`UPDATE grades SET ${campos.map((c) => '`' + CAMPOS[c].grade + '` = :' + c).join(', ')}, DATA_RECADASTRO = :data WHERE CODIGO = :codigo`, { ...valoresGrade(dados), data: hoje(), codigo }, transaction);
		return codigo;
	}
	return inserir(`INSERT INTO grades (${campos.map((c) => '`' + CAMPOS[c].grade + '`').join(', ')}, DATA_CADASTRO, DATA_RECADASTRO)
		VALUES (${campos.map((c) => ':' + c).join(', ')}, :data, :data)`, { ...valoresGrade(dados), data: hoje() }, transaction);
}

/** Código de barras automático nas unidades sem código (GERA_CODBARRAS_UNDPROD_AUT), como o desktop ao informar o fator. */
function barrasAutomaticas(grade, unidades, regras) {
	if (!regras.codigo_barras_automatico) return unidades;
	return unidades.map((u) => (u.codigo_barras ? u : { ...u, codigo_barras: regrasGrade.codigoBarrasUnidade(grade, u.fator_qtde, regras.qtde_carac_bar) || null }));
}

async function gravarUnidadesGrade(grade, unidades, transaction) {
	await executar('DELETE FROM unid_grade WHERE GRADE = :grade', { grade }, transaction);
	for (const [i, u] of unidades.entries()) {
		await executar(`INSERT INTO unid_grade (GRADE, ITEM, CODUNID, SIGLA, DESCRICAO, FRACIONAVEL, FATOR_QTDE, FATOR_VAL, PADR_ENT, PADR_SAI, CODIGO_BARRAS)
			VALUES (:grade, :item, :codunid, :sigla, :descricao, :fracionavel, :fator_qtde, :fator_val, :padr_ent, :padr_sai, :codigo_barras)`,
			{ ...u, grade, item: i + 1, sigla: u.sigla.slice(0, 3) }, transaction);
	}
}

/** Preços da grade nova (preço e promoção por tabela; a tabela padrão sempre tem a linha). */
async function gravarPrecosGrade(grade, precos, transaction) {
	const tabelas = await consultar("SELECT CODIGO codigo, PADRAO padrao FROM tab_precos WHERE ATIVO = 'S'", {}, transaction);
	for (const p of precos) {
		const tabela = tabelas.find((t) => Number(t.codigo) === p.tabela);
		if (!tabela) continue;
		const [atual] = await consultar('SELECT CODIGO codigo FROM grade_tabprecos WHERE TABELA = :tabela AND GRADE = :grade AND LIG_PROD_REFERENCIA = 0', { tabela: p.tabela, grade }, transaction);
		await servicoPrecos.gravarPrecoGrade({
			grade, tabela: p.tabela, preco: p.preco, promocao: p.promocao, validProm: p.valid_prom,
			codigo: atual ? atual.codigo : null, criar: p.preco > 0 || p.promocao > 0 || tabela.padrao === 'S',
		}, { transaction });
	}
	for (const t of tabelas.filter((x) => x.padrao === 'S' && !precos.some((p) => p.tabela === Number(x.codigo)))) {
		const [atual] = await consultar('SELECT CODIGO codigo FROM grade_tabprecos WHERE TABELA = :tabela AND GRADE = :grade AND LIG_PROD_REFERENCIA = 0', { tabela: Number(t.codigo), grade }, transaction);
		if (!atual) await servicoPrecos.gravarPrecoGrade({ grade, tabela: Number(t.codigo), preco: 0, promocao: 0, validProm: SEM_DATA, criar: true }, { transaction });
	}
}

/** Unidades da grade num produto: atualiza a do mesmo cadastro de unidade, inclui as novas e remove as que saíram. */
async function unidadesNoProduto(produto, unidades, transaction) {
	const atuais = await consultar('SELECT CODIGO codigo, CODUNID codunid, SIGLA_UNIDADE_TRIBUTARIA s, CONVERSAO_UNIDADE_TRIBUTARIA c FROM unid_prod WHERE PRODUTO = :produto', { produto }, transaction);
	const lista = unidades.map((u) => {
		const atual = atuais.find((a) => Number(a.codunid) === Number(u.codunid));
		// Mantém a unidade tributária já informada no produto
		return { ...u, codigo: atual ? atual.codigo : 0, sigla_unidade_tributaria: atual ? texto(atual.s) : '', conversao_unidade_tributaria: atual ? Number(atual.c) || 0 : 0 };
	});
	await gravarUnidades(produto, lista, transaction);
}

/** Preços da grade (preço e promoção de cada tabela) para um produto novo de uma grade que já existe. */
async function precosDaGrade(grade, transaction) {
	const linhas = await consultar(`SELECT TABELA tabela, PRECO preco, PROMOCAO promocao, VALID_PROM valid_prom, PROMOCIONAL_MARCADO promocional
		FROM grade_tabprecos WHERE GRADE = :grade AND LIG_PROD_REFERENCIA = 0`, { grade }, transaction);
	return linhas.map((l) => ({ tabela: Number(l.tabela), preco: Number(l.preco) || 0, promocao: Number(l.promocao) || 0, valid_prom: dataValida(l.valid_prom) ? l.valid_prom : SEM_DATA, promocional: l.promocional === 'S' }));
}

/** Etiquetas da grade (grade_imagem) e dos produtos dela (produto_imagem), como salvarEtiquetas / salvarEtiquetasProdutos. */
async function gravarEtiquetas(grade, ids, transaction) {
	await executar('DELETE FROM grade_imagem WHERE GRADE_ID = :grade', { grade }, transaction);
	for (const [i, id] of ids.entries()) await executar('INSERT INTO grade_imagem (IMAGEM_ID, GRADE_ID, SEQUENCIA) VALUES (:id, :grade, :seq)', { id, grade, seq: i + 1 }, transaction);
}
async function etiquetasNoProduto(produto, ids, transaction) {
	await executar('DELETE FROM produto_imagem WHERE ID_PRODUTO = :produto', { produto }, transaction);
	for (const [i, id] of ids.entries()) await executar('INSERT INTO produto_imagem (ID_IMAGEM, ID_PRODUTO, SEQUENCIA) VALUES (:id, :produto, :seq)', { id, produto, seq: i + 1 }, transaction);
}

/** Fotos da grade copiadas para um produto novo da grade (atualizarFotosDoProduto). */
async function fotosNoProduto(grade, produto, transaction) {
	await executar(`INSERT INTO fotos_prod (PRODUTO, SEQ, DESCRICAO, FOTO)
		SELECT :produto, fg.SEQ, fg.DESCRICAO, fg.FOTO FROM fotos_grade fg WHERE fg.GRADE = :grade
		AND NOT EXISTS (SELECT 1 FROM fotos_prod x WHERE x.PRODUTO = :produto AND x.SEQ = fg.SEQ)`, { grade, produto }, transaction);
}

/** Descrição montada da variação, com os dados de grupo e subgrupo da grade. */
function textosDaVariacao(codigo, dados, contexto, v) {
	return regrasGrade.textosVariacao({
		tipo: dados.tipo_identificacao, modelo: dados.configuracao_nome_produto,
		grade: { codigo, descricao: dados.descricao, descr_reduz: dados.descr_reduz, descricao_ecommerce: dados.descricao_ecommerce },
		grupo: contexto.grupo, subgrupo: contexto.subgrupo, caracteristicas: v.detalhes,
	});
}

async function contextoDescricao(dados, transaction) {
	const [grupo] = await consultar('SELECT CODIGO codigo, TRIM(NOME) nome, TRIM(COALESCE(NOME_REDUZIDO, \'\')) nome_reduzido FROM cad_pgru WHERE CODIGO = :grupo', dados, transaction);
	const [subgrupo] = dados.subgrupo ? await consultar('SELECT CODIGO codigo, TRIM(DESCRICAO) descricao, TRIM(COALESCE(DESCRICAO_REDUZIDA, \'\')) descricao_reduzida FROM subgrupos WHERE COD_GRUPO = :grupo AND CODIGO = :subgrupo', dados, transaction) : [];
	return { grupo: grupo || { codigo: dados.grupo }, subgrupo: subgrupo || { codigo: dados.subgrupo } };
}

/**
 * Grava os produtos das variações e copia o que mudou na grade. `ctx`: { unidades, precos (lista simples da grade nova),
 * unidadesMudaram, camposMudaram, novaGrade, engenharia (o que mudou), etiquetas (ids|null), etiquetasMudaram,
 * reativar, req }. Devolve os avisos (descrição cortada) e os produtos novos.
 */
async function gravarVariacoes(grade, dados, eixos, variacoes, ctx, transaction) {
	const colunas = Object.entries(CAMPOS).filter(([, c]) => c.produto).map(([nome, c]) => ({ nome, coluna: c.produto }));
	const atuais = await consultar('SELECT CODIGO codigo FROM cad_prod WHERE GRADE = :grade', { grade }, transaction);
	const valoresAntes = ctx.variacoesAntes || new Map();
	const mantidos = new Set(variacoes.map((v) => v.produto).filter(Boolean));
	const avisos = [];
	const novos = [];

	// Variações retiradas: o produto só sai se não tiver movimento (a tela recebe o 409 com o motivo e mantém a linha)
	for (const r of atuais.filter((a) => !mantidos.has(a.codigo))) {
		const usos = await emUso(USOS().filter((u) => u.nome !== 'grade(s)'), { codigo: r.codigo });
		if (usos.length) throw { status: 409, message: `A variação (produto ${r.codigo}) tem movimento e não pode ser removida: ${usos.join(', ')}. Desmarque "Ativa" para tirá-la de uso.`, produto: r.codigo };
		await executar(`DELETE FROM ${PRINCIPAL}.prod_setor WHERE PRODUTO = :codigo AND ESTOQUE = 0`, r, transaction);
		await servicoPrecos.excluirPrecosProduto(r.codigo, { transaction });
		for (const tabela of ['itens_grade', 'unid_prod', 'carac_prod', 'fotos_prod']) await executar(`DELETE FROM ${tabela} WHERE PRODUTO = :codigo`, r, transaction);
		await executar('DELETE FROM produto_imagem WHERE ID_PRODUTO = :codigo', r, transaction);
		await require('../compra/produto_estrutura').interno.excluirEstrutura(r.codigo, transaction);
		await executar('DELETE FROM cad_prod WHERE CODIGO = :codigo', r, transaction);
	}

	const desc = await contextoDescricao(dados, transaction);
	const textosMudaram = ctx.novaGrade || CAMPOS_DESCRICAO.some((c) => ctx.camposMudaram.includes(c));
	const precosNovos = ctx.novaGrade ? ctx.precos : await precosDaGrade(grade, transaction);
	const data = hoje();
	for (const v of variacoes) {
		const textos = textosDaVariacao(grade, dados, desc, v);
		if (textos.longa) avisos.push(`A descrição montada da variação ${v.chave} passou do tamanho do campo e foi cortada.`);
		const ativo = dados.ativo === 'N' ? 'N' : (ctx.reativar ? 'S' : v.ativo);
		const valores = {
			...valoresGrade(dados), descricao: textos.descricao, num_original: textos.num_original ?? dados.num_original, outro_cod: textos.outro_cod ?? dados.outro_cod,
			descricao_ecommerce: textos.descricao_ecommerce ?? dados.descricao_ecommerce, num_fabricante: v.num_fabricante, peso: v.peso === null ? dados.peso : v.peso,
			ativo, grade, data,
		};
		let novo = false;
		if (!v.produto) {
			v.produto = await inserir(`INSERT INTO cad_prod (GRADE, DESCRICAO, DESCRICAO_ECOMMERCE, NUM_FABRICANTE, peso, ATIVO, ${colunas.map((c) => '`' + c.coluna + '`').join(', ')}, DATA_CADASTRO, DATA_RECAD)
				VALUES (:grade, :descricao, :descricao_ecommerce, :num_fabricante, :peso, :ativo, ${colunas.map((c) => ':' + c.nome).join(', ')}, :data, :data)`, valores, transaction);
			if (!v.num_fabricante) {
				v.num_fabricante = regrasGrade.codigoBarrasVariacao(v.produto);
				await executar('UPDATE cad_prod SET NUM_FABRICANTE = :num WHERE CODIGO = :produto', { num: v.num_fabricante, produto: v.produto }, transaction);
			}
			await unidadesNoProduto(v.produto, ctx.unidades, transaction);
			await gravarPrecos(v.produto, precosNovos, transaction, ctx.req ? ctx.req.userId : 0);
			// Como o desktop: o produto novo já nasce nos setores ativos (saldo zero, unidade de entrada)
			await require('../../services/estoque/movimento').criarLinhasSetores(v.produto, { transaction, req: ctx.req });
			if (!ctx.novaGrade) await fotosNoProduto(grade, v.produto, transaction);
			novo = true;
			novos.push(v.produto);
		} else {
			// Campos comuns só são copiados quando mudaram na grade (preserva ajustes feitos no produto)
			const antes = valoresAntes.get(v.produto) || {};
			const mudouValores = JSON.stringify(antes.valores || {}) !== JSON.stringify(Object.fromEntries(eixos.map((e) => [e, v.valores[e]])));
			const copiar = colunas.filter((c) => ctx.camposMudaram.includes(c.nome));
			const sets = ['NUM_FABRICANTE = :num_fabricante', 'ATIVO = :ativo', 'DATA_RECAD = :data', ...copiar.map((c) => '`' + c.coluna + '` = :' + c.nome)];
			if (!v.num_fabricante) valores.num_fabricante = v.num_fabricante = regrasGrade.codigoBarrasVariacao(v.produto);
			if (v.peso !== null || ctx.camposMudaram.includes('peso')) sets.push('peso = :peso');
			if (textosMudaram || mudouValores) {
				sets.push('DESCRICAO = :descricao');
				if (textos.descricao_ecommerce !== null || ctx.camposMudaram.includes('descricao_ecommerce')) sets.push('DESCRICAO_ECOMMERCE = :descricao_ecommerce');
				if (textos.num_original !== null && !copiar.some((c) => c.nome === 'num_original')) sets.push('NUM_ORIGINAL = :num_original');
				if (textos.outro_cod !== null && !copiar.some((c) => c.nome === 'outro_cod')) sets.push('OUTRO_COD = :outro_cod');
			}
			await executar(`UPDATE cad_prod SET ${sets.join(', ')} WHERE CODIGO = :produto AND GRADE = :grade`, { ...valores, produto: v.produto }, transaction);
			if (ctx.unidadesMudaram) await unidadesNoProduto(v.produto, ctx.unidades, transaction);
			if (!mudouValores && !ctx.novaGrade && antes.valores) {
				await engenharia.copiarParaProduto(grade, v.produto, { novo: false, ...ctx.engenharia }, transaction);
				if (ctx.etiquetasMudaram) await etiquetasNoProduto(v.produto, ctx.etiquetas, transaction);
				continue;
			}
		}
		if (novo || !valoresAntes.has(v.produto) || JSON.stringify((valoresAntes.get(v.produto) || {}).valores || {}) !== JSON.stringify(Object.fromEntries(eixos.map((e) => [e, v.valores[e]])))) {
			await executar('DELETE FROM itens_grade WHERE GRADE = :grade AND PRODUTO = :produto', { grade, produto: v.produto }, transaction);
			for (const e of eixos) {
				await executar('INSERT INTO itens_grade (GRADE, PRODUTO, CARAC, VALOR) VALUES (:grade, :produto, :carac, :valor)', { grade, produto: v.produto, carac: e, valor: v.valores[e] }, transaction);
			}
		}
		await engenharia.copiarParaProduto(grade, v.produto, { novo, ...ctx.engenharia }, transaction);
		if (ctx.etiquetas && (novo || ctx.etiquetasMudaram)) await etiquetasNoProduto(v.produto, ctx.etiquetas, transaction);
	}
	return { avisos, novos };
}

const resumoUnidades = (lista) => (lista || []).map((u) => `${String(u.sigla).trim()} x${Number(u.fator_qtde)}${u.padr_ent === 'S' ? ' (entrada)' : ''}${u.padr_sai === 'S' ? ' (saída)' : ''}${u.codigo_barras ? ` [${u.codigo_barras}]` : ''}`).join('; ');
const REGRA_CUSTO = { LUCRO_BRUTO: 'mantém o preço', PRECO_VENDA: 'mantém o lucro' };
const moedaLog = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const resumoPrecos = (lista) => (lista || []).filter((p) => p.codigo || p.preco).map((p) => {
	const promo = Number(p.promocao) > 0 ? ` (promoção ${moedaLog(p.promocao)} ${p.valid_prom ? `até ${p.valid_prom}` : 'sem prazo'}${p.promocional === 'N' ? ', desligada' : ''})` : '';
	const margem = Number(p.margem_adicional) > 0 ? `, margem adicional ${Number(p.margem_adicional).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%` : '';
	const regra = REGRA_CUSTO[p.ajuste_custo] ? `, custo médio: ${REGRA_CUSTO[p.ajuste_custo]}` : '';
	const desc = p.descontos ? `, desconto máximo ${p.descontos}` : '';
	return `${String(p.tabela_nome || p.nome).trim()}: ${moedaLog(p.preco)}${promo}${margem}${regra}${desc}`;
}).join('; ');

function paraLog(g) {
	if (!g) return null;
	const p = {};
	const decimal = (v, casas = 4) => (v === null || v === undefined || v === '' ? '' : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: casas }));
	Object.keys(CAMPOS).forEach((campo) => {
		const t = CAMPOS[campo].tipo;
		p[campo] = t === 'sn' ? SIM_NAO[g[campo]] || g[campo] : t === 'decimal' ? decimal(g[campo]) : g[campo];
	});
	const nomeado = (cod, nome) => (Number(cod) ? `${cod} - ${nome || '?'}` : '');
	p.ativo = g.ativo === 'N' ? 'Inativa' : 'Ativa';
	p.tipo = TIPOS[g.tipo] || `Tipo ${g.tipo}`;
	p.carac_descr = CARAC_DESCR[g.carac_descr] || g.carac_descr;
	p.tipo_identificacao = regrasGrade.TIPOS_IDENTIFICACAO[g.tipo_identificacao] || g.tipo_identificacao;
	p.grupo = nomeado(g.grupo, g.grupo_nome);
	p.subgrupo = nomeado(g.subgrupo, g.subgrupo_nome);
	p.marca = nomeado(g.marca, g.marca_nome);
	p.categoria = nomeado(g.categoria, g.categoria_nome);
	p.class_fiscal = g.ncm || nomeado(g.class_fiscal, '');
	p.id_projeto = Number(g.id_projeto) ? String(g.id_projeto) : '';
	p.id_atividade = Number(g.id_atividade) ? String(g.id_atividade) : '';
	p.custo_medio = decimal(g.custo_medio || 0);
	p.ult_custo = decimal(g.ult_custo || 0);
	p.unidades = resumoUnidades(g.unidades);
	p.precos = resumoPrecos(g.precos);
	p.variacoes = (g.variacoes || []).map((v) => `${v.produto}: ${(g.eixos || []).map((e) => v.valores[e.carac]).join(' / ')}${v.num_fabricante ? ` [${String(v.num_fabricante).trim()}]` : ''}${v.ativo === 'N' ? ' (inativa)' : ''}`).join('; ');
	p.etiquetas = (g.etiquetas || []).map((e) => `${e.imagem} - ${e.descricao || '?'}`).join('; ');
	Object.assign(p, engenharia.camposLog(g.engenharia));
	return p;
}

async function validarTudo(body, atual, regras) {
	const { dados, problemas, confirmar } = await montarGrade(body, atual, regras);
	const unidades = await montarUnidadesGrade(body.unidades === undefined && atual ? atual.unidades : body.unidades, dados, regras, problemas);
	const precos = montarPrecos(body.precos, problemas) || [];
	const { eixos, variacoes } = await montarVariacoes(body, atual ? atual.codigo : 0, problemas);
	const eng = atual ? atual.engenharia : { caracteristicas_tecnicas: [], estrutura: [], servicos: [] };
	const caracteristicas = await engenharia.montarCaracteristicas(body.caracteristicas_tecnicas, eng.caracteristicas_tecnicas, problemas);
	const estruturaGrade = await engenharia.montarEstruturaGrade(body.estrutura, eng.estrutura, variacoes.map((v) => v.produto).filter(Boolean), problemas);
	const servicos = await engenharia.montarServicos(body.servicos, eng.servicos, problemas);
	const etiquetas = await montarEtiquetas(body.etiquetas, atual ? atual.etiquetas : [], problemas);
	return { dados, unidades, precos, eixos, variacoes, problemas, confirmar, caracteristicas, estruturaGrade, servicos, etiquetas };
}

/** O que mudou na engenharia, no formato de engenharia.copiarParaProduto. */
function engenhariaParaCopiar({ caracteristicas, estruturaGrade, servicos }, atual) {
	const eng = atual ? atual.engenharia : null;
	return {
		caracteristicas: caracteristicas.caracteristicas ? { lista: caracteristicas.caracteristicas, mudou: caracteristicas.mudou } : (eng ? { lista: eng.caracteristicas_tecnicas.filter((c) => c.marcada), mudou: false } : null),
		estrutura: estruturaGrade.estrutura ? { lista: estruturaGrade.estrutura, mudou: estruturaGrade.mudou } : (eng ? { lista: eng.estrutura, mudou: false } : null),
		servicos: servicos.servicos ? { lista: servicos.servicos, mudou: servicos.mudou } : (eng ? { lista: eng.servicos, mudou: false } : null),
	};
}

const respostaConfirmar = (res, c) => res.status(409).json({ message: c.mensagem, titulo: c.titulo, confirmar: c.chave, pergunta: !!c.pergunta });

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO.novo, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (300.02)');
	const body = { ...(req.body || {}) };
	try {
		const regras = await regrasTela();
		// Como o desktop (Grades.pas 1121-1133): grade nova só com característica de grade cadastrada
		if (!regras.tem_caracteristicas) return res.status(422).json({ message: 'É necessário cadastrar as Características de Grade para criar uma nova Grade.', problemas: ['É necessário cadastrar as Características de Grade para criar uma nova Grade.'] });
		// Valores iniciais da grade nova (QueryGradeNewRecord)
		if (body.mov_saldo === undefined) body.mov_saldo = regras.mov_saldo_padrao;
		if (body.usar_desc === undefined) body.usar_desc = 'S';
		if (body.tipo_identificacao === undefined) body.tipo_identificacao = regras.tipo_identificacao_padrao;
		const v = await validarTudo(body, null, regras);
		if (v.problemas.length) return res.status(422).json({ message: v.problemas.join('; '), problemas: v.problemas });
		if (v.confirmar) return respostaConfirmar(res, v.confirmar);
		const precosInformados = v.precos.some((p) => p.preco > 0 || p.promocao > 0);
		if (precosInformados && !await require('../compra/produto_precos').interno.permissoes(req).then((p) => p.alterar)) {
			return res.status(403).json({ message: `Você não tem permissão para informar preços.<br><br><b>Solicite a um supervisor a liberação de uma destas funções no caminho:</b><br><small>${CAMINHO_PERMISSAO.replace('Grades &gt; 300 - Cadastro', '009 - Cadastro')} &gt; Marcar Acessar a guia Custos Preços (009.17) ou Preços/promoções do produto (009.22)</small>` });
		}
		// CARAC_DESCR 'I' (apenas nas impressões): as características técnicas entram na descrição da grade nova
		if (v.dados.carac_descr === 'I' && v.caracteristicas.caracteristicas && v.caracteristicas.caracteristicas.length) {
			const cad = await engenharia.lerCaracteristicas(0);
			v.dados.descricao = regrasGrade.descricaoComCaracteristicas(v.dados.descricao, v.caracteristicas.caracteristicas.map((c) => ({ valor: c.valor, unidade: (cad.find((x) => x.carac === c.carac) || {}).unidade }))).slice(0, 150);
		}
		let resultado = { avisos: [] };
		const copiaDe = Number(helper.verificarDecodificarPk(body.copia_de || 0)) || 0;
		if (copiaDe && !(await consultar('SELECT 1 x FROM grades WHERE CODIGO = :c', { c: copiaDe })).length) return res.status(422).json({ message: 'A grade de origem da cópia não existe mais.', problemas: ['A grade de origem da cópia não existe mais.'] });
		const codigo = await publico.transaction(async (transaction) => {
			const id = await gravarGrade(0, v.dados, transaction);
			const unidades = barrasAutomaticas(id, v.unidades, regras);
			await gravarUnidadesGrade(id, unidades, transaction);
			await gravarPrecosGrade(id, v.precos, transaction);
			// Duplicar grade: margens adicionais e descontos máximos da original (não aparecem no formulário da grade nova)
			if (copiaDe) await servicoPrecos.grade.duplicarPrecosGrade(copiaDe, id, { transaction });
			if (v.caracteristicas.caracteristicas) await engenharia.gravarCaracteristicas(id, v.caracteristicas.caracteristicas, transaction);
			if (v.estruturaGrade.estrutura) await engenharia.gravarEstrutura(id, v.estruturaGrade.estrutura, transaction);
			if (v.servicos.servicos) await engenharia.gravarServicos(id, v.servicos.servicos, transaction);
			if (v.etiquetas.etiquetas) await gravarEtiquetas(id, v.etiquetas.etiquetas, transaction);
			resultado = await gravarVariacoes(id, v.dados, v.eixos, v.variacoes, {
				unidades, precos: v.precos, unidadesMudaram: true, camposMudaram: Object.keys(CAMPOS), novaGrade: true,
				engenharia: engenhariaParaCopiar(v, null), etiquetas: v.etiquetas.etiquetas || [], etiquetasMudaram: true, req,
			}, transaction);
			return id;
		});
		const grade = await lerGrade(codigo);
		await auditoria.registrar(req, { ...logCom(grade), registroId: codigo, acao: 'I', depois: { ...paraLog(grade), ...(copiaDe ? { copia_de: copiaDe } : {}) }, rotulos: { ...logCom(grade).rotulos, copia_de: 'Cópia da grade' }, descricao: grade.descricao });
		await require('../../services/integracao/anymarket/enfileirar').grade(codigo);
		await require('../../services/integracao/commerceplus/enfileirar').grade(codigo);
		await require('../../services/integracao/tray/enfileirar').grade(codigo);
		await require('../../services/integracao/wapstore/enfileirar').grade(codigo);
		res.json({ ...grade, avisos: resultado.avisos });
	} catch (erro) {
		if (erro && erro.status) return res.status(erro.status).json({ message: erro.message });
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO.alterar, req.userId)) return semPermissao(res, 'alterar', 'Alterar (300.03)');
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	const body = req.body || {};
	try {
		const antes = await lerGrade(codigo);
		if (!antes) return res.status(404).json({ message: 'Grade não encontrada.' });
		const regras = await regrasTela();
		const v = await validarTudo(body, antes, regras);
		const precosGrade = require('./grade_extras');
		// Custo médio e último custo da grade (aba de preços): 009.17/009.22 + 009.11 e, no último custo, 009.18
		const custo = await precosGrade.interno.conferirCusto(req, body, antes, v.problemas);
		// Edições de preço por tabela (o mesmo bloco do cadastro de produtos)
		const edicoes = await precosGrade.interno.conferirEdicoes(req, body.precos_edicoes);
		if (v.problemas.length) return res.status(422).json({ message: v.problemas.join('; '), problemas: v.problemas });
		if (custo.erro) return res.status(403).json({ message: custo.erro });
		if (edicoes.erro) {
			const e = edicoes.erro;
			return e.funcoes ? require('../compra/produto_precos').interno.semPermissao(res, e.acao, e.funcoes) : res.status(e.status).json({ message: e.message });
		}
		if (v.confirmar) return respostaConfirmar(res, v.confirmar);
		// Reativar a grade: pergunta se as variações também voltam a ficar ativas (sem a resposta, 409 com a pergunta)
		const reativando = antes.ativo === 'N' && v.dados.ativo === 'S' && antes.variacoes.some((x) => x.ativo === 'N');
		if (reativando && typeof body.reativar_variacoes !== 'boolean') {
			return respostaConfirmar(res, { chave: 'reativar_variacoes', pergunta: true, titulo: 'Reativar as variações?', mensagem: 'A grade volta a ficar ativa. Deseja reativar também as variações (produtos) dela?' });
		}
		// Custo médio alterado: como o desktop, pergunta se os produtos da grade recebem o custo novo
		if (custo.custoMudou && antes.variacoes.length && typeof body.custo_nas_variacoes !== 'boolean') {
			return respostaConfirmar(res, {
				chave: 'custo_nas_variacoes', pergunta: true, titulo: 'Custo médio alterado',
				mensagem: 'O custo médio da grade foi alterado. Deseja levar o custo novo também para os produtos da grade? Isso atualiza os preços de venda ou os lucros deles em todas as tabelas de preço, conforme a regra de cada tabela (os preços promocionais não mudam).',
			});
		}

		// O que mudou na grade é copiado para todos os produtos; o resto mantém os ajustes feitos em cada produto
		const igual = (a, b) => (typeof b === 'number' ? Number(a || 0) === b : String(a ?? '') === String(b ?? ''));
		const camposMudaram = Object.keys(CAMPOS).filter((c) => !igual(antes[c], v.dados[c]));
		const unidades = barrasAutomaticas(codigo, v.unidades, regras);
		const chaveUn = (lista) => JSON.stringify(lista.map((u) => [Number(u.codunid), String(u.sigla).trim(), Number(u.fator_qtde), Number(u.fator_val), u.fracionavel, u.padr_ent, u.padr_sai, texto(u.codigo_barras)]));
		const unidadesMudaram = chaveUn(antes.unidades) !== chaveUn(unidades);
		const variacoesAntes = new Map(antes.variacoes.map((x) => [x.produto, { valores: Object.fromEntries(antes.eixos.map((e) => [Number(e.carac), x.valores[e.carac]])) }]));
		let resultado = { avisos: [] };
		await publico.transaction(async (transaction) => {
			await gravarGrade(codigo, v.dados, transaction);
			if (unidadesMudaram) await gravarUnidadesGrade(codigo, unidades, transaction);
			if (v.caracteristicas.mudou) await engenharia.gravarCaracteristicas(codigo, v.caracteristicas.caracteristicas, transaction);
			if (v.estruturaGrade.mudou) await engenharia.gravarEstrutura(codigo, v.estruturaGrade.estrutura, transaction);
			if (v.servicos.mudou) await engenharia.gravarServicos(codigo, v.servicos.servicos, transaction);
			if (v.etiquetas.mudou) await gravarEtiquetas(codigo, v.etiquetas.etiquetas, transaction);
			resultado = await gravarVariacoes(codigo, v.dados, v.eixos, v.variacoes, {
				unidades, unidadesMudaram, camposMudaram, novaGrade: false, variacoesAntes,
				engenharia: engenhariaParaCopiar(v, antes), etiquetas: v.etiquetas.etiquetas || antes.etiquetas.map((e) => Number(e.imagem)),
				etiquetasMudaram: v.etiquetas.mudou, reativar: reativando && body.reativar_variacoes === true, req,
			}, transaction);
			// Preços: custo da grade, edições por tabela e a cópia para as variações (services/precos/grade.js)
			await precosGrade.interno.gravarPrecos(codigo, { custo, edicoes: edicoes.lista, custoNasVariacoes: body.custo_nas_variacoes === true, unidades }, { transaction, usuario: req.userId });
		});
		const depois = await lerGrade(codigo);
		await auditoria.registrar(req, { ...logCom(antes, depois), registroId: codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: depois.descricao });
		await require('../../services/integracao/anymarket/enfileirar').grade(codigo);
		await require('../../services/integracao/commerceplus/enfileirar').grade(codigo);
		await require('../../services/integracao/tray/enfileirar').grade(codigo);
		await require('../../services/integracao/wapstore/enfileirar').grade(codigo);
		res.json({ ...depois, avisos: resultado.avisos });
	} catch (erro) {
		if (erro && erro.status) return res.status(erro.status).json({ message: erro.message, produto: erro.produto });
		const tabela = referenciaBloqueada(erro);
		if (tabela) return res.status(409).json({ message: `Um item removido ainda é usado na tabela ${tabela} do MaestriaTech desktop.` });
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO.excluir, req.userId)) return semPermissao(res, 'excluir', 'Excluir (300.04)');
	const codigos = String(req.params.id).split(',').map((v) => Number(helper.verificarDecodificarPk(v)) || 0).filter(Boolean);
	try {
		const grades = [];
		for (const codigo of codigos) {
			const g = await lerGrade(codigo);
			if (g) grades.push(g);
		}
		if (!grades.length) return res.status(404).json({ message: 'Grade(s) não encontrada(s).' });
		const bloqueadas = [];
		for (const g of grades) {
			for (const v of g.variacoes) {
				const usos = await emUso(USOS().filter((u) => u.nome !== 'grade(s)'), { codigo: v.produto });
				if (usos.length) { bloqueadas.push(`${g.descricao} (produto ${v.produto}): ${usos.join(', ')}`); break; }
			}
		}
		if (bloqueadas.length) return res.status(409).json({ message: `Grade com produtos movimentados não pode ser excluída; inative a grade. ${bloqueadas.join('; ')}`, bloqueados: bloqueadas });
		await publico.transaction(async (transaction) => {
			for (const g of grades) {
				for (const v of g.variacoes) {
					const r = { codigo: v.produto };
					await executar(`DELETE FROM ${PRINCIPAL}.prod_setor WHERE PRODUTO = :codigo AND ESTOQUE = 0`, r, transaction);
					await servicoPrecos.excluirPrecosProduto(v.produto, { transaction });
					for (const tabela of ['unid_prod', 'carac_prod', 'fotos_prod']) await executar(`DELETE FROM ${tabela} WHERE PRODUTO = :codigo`, r, transaction);
					await executar('DELETE FROM produto_imagem WHERE ID_PRODUTO = :codigo', r, transaction);
					await require('../compra/produto_estrutura').interno.excluirEstrutura(v.produto, transaction);
				}
				const r = { grade: g.codigo };
				await executar('DELETE FROM itens_grade WHERE GRADE = :grade', r, transaction);
				await executar('DELETE FROM cad_prod WHERE GRADE = :grade', r, transaction);
				await servicoPrecos.excluirPrecosGrade(g.codigo, { transaction });
				for (const [tabela, coluna] of [['unid_grade', 'GRADE'], ['caracteristicas_grade', 'GRADE_ID'], ['fotos_grade', 'GRADE'], ['com_grade', 'GRADE'], ['com_serv_grade', 'GRADE'], ['grade_imagem', 'GRADE_ID']]) {
					await executar(`DELETE FROM ${tabela} WHERE ${coluna} = :grade`, r, transaction);
				}
				await executar('DELETE FROM grades WHERE CODIGO = :grade', r, transaction);
			}
		});
		for (const g of grades) await auditoria.registrar(req, { ...logCom(g), registroId: g.codigo, acao: 'E', antes: paraLog(g), descricao: g.descricao });
		res.json({ message: `${grades.length} grade(s) removida(s).` });
	} catch (erro) {
		const tabela = referenciaBloqueada(erro);
		if (tabela) return res.status(409).json({ message: `A grade não pode ser excluída porque ainda é usada na tabela ${tabela} do MaestriaTech desktop; inative a grade.` });
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

// Usados por grade_extras.js (duplicar, cópias, preços)
module.exports.interno = { lerGrade, regrasTela, paraLog, logCom, LOG, CAMPOS, PERMISSAO, CAMINHO_PERMISSAO, semPermissao, consultar, executar, inserir, texto };
