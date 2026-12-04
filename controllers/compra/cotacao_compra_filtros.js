const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const { SITUACOES } = require('../../services/compras/cotacao_compra');

/*
 * Filtro avançado e colunas da grid da listagem de Compras > Cotações (controllers/compra/cotacao_compra.js).
 * As expressões usam os apelidos da listagem: "c" (cad_cota), "cp" (cotacao_complemento, da web) e "v" (cad_vend do
 * comprador) — os únicos ligados também na contagem; o resto vai em subconsulta. Mantenha CAMPOS e COLUNAS alinhados.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

// Fornecedor que respondeu: resposta gravada na web (respondida ou recusou) ou algum preço digitado (inclusive no desktop)
const RESPONDEU = (fc) => `(EXISTS (SELECT 1 FROM ${P()}_principal.cotacao_fornecedor_resposta r WHERE r.COTACAO = ${fc}.COTACAO AND r.FORNECEDOR = ${fc}.FORNECEDOR AND r.SITUACAO IN ('C', 'D'))
	OR EXISTS (SELECT 1 FROM ${P()}_principal.valor_cota vr WHERE vr.COTACAO = ${fc}.COTACAO AND vr.FORNECEDOR = ${fc}.FORNECEDOR AND vr.VALOR > 0))`;

const SQL = {
	// Produtos e serviços (ser_cota) da cotação, mais os itens sem cadastro ainda abertos (os cadastrados já estão em pro_cota/ser_cota)
	itens: () => `((SELECT COUNT(*) FROM ${P()}_principal.pro_cota pi WHERE pi.COTACAO = c.CODIGO) + (SELECT COUNT(*) FROM ${P()}_principal.ser_cota si WHERE si.COTACAO = c.CODIGO)
		+ ${SQL.semCadastro()})`,
	// Itens sem cadastro abertos (docs/compras/item_sem_cadastro.md): precisam ser cadastrados ou associados antes do orçamento
	semCadastro: () => `(SELECT COUNT(*) FROM ${P()}_principal.cotacao_item_sem_cadastro ia WHERE ia.COTACAO = c.CODIGO AND ia.SITUACAO = 'A')`,
	fornecedores: () => `(SELECT COUNT(*) FROM ${P()}_principal.for_cota fc WHERE fc.COTACAO = c.CODIGO)`,
	respondidos: () => `(SELECT COUNT(*) FROM ${P()}_principal.for_cota fc WHERE fc.COTACAO = c.CODIGO AND ${RESPONDEU('fc')})`,
	orcamentos: () => `(SELECT COUNT(*) FROM ${P()}_principal.for_cota fc WHERE fc.COTACAO = c.CODIGO AND fc.ORCAMENTO > 0)`,
	// Menor custo possível: por item, o menor (preço − desconto) com o IPI informado, entre os fornecedores que cotaram
	melhorTotal: () => `(COALESCE((SELECT SUM(pm.QUANTIDADE * (SELECT MIN((vm.VALOR - vm.DESCONTO) * (1 + COALESCE((SELECT ri.PERC_IPI FROM ${P()}_principal.cotacao_resposta_item ri
		WHERE ri.COTACAO = vm.COTACAO AND ri.FORNECEDOR = vm.FORNECEDOR AND ri.PROD_SERV = 'P' AND ri.COD_PROD_SERV = vm.COD_PROD_SERV), 0) / 100))
		FROM ${P()}_principal.valor_cota vm WHERE vm.COTACAO = pm.COTACAO AND vm.PROD_SERV = 'P' AND vm.COD_PROD_SERV = pm.PRODUTO AND vm.VALOR > 0
		AND NOT EXISTS (SELECT 1 FROM ${P()}_principal.cotacao_resposta_item rn WHERE rn.COTACAO = vm.COTACAO AND rn.FORNECEDOR = vm.FORNECEDOR
		AND rn.PROD_SERV = 'P' AND rn.COD_PROD_SERV = vm.COD_PROD_SERV AND rn.DISPONIVEL = 'N')))
		FROM ${P()}_principal.pro_cota pm WHERE pm.COTACAO = c.CODIGO), 0)
		+ COALESCE((SELECT SUM(sm.QUANTIDADE * (SELECT MIN(vs.VALOR - vs.DESCONTO) FROM ${P()}_principal.valor_cota vs
			WHERE vs.COTACAO = sm.COTACAO AND vs.PROD_SERV = 'S' AND vs.COD_PROD_SERV = sm.SERVICO AND vs.VALOR > 0))
			FROM ${P()}_principal.ser_cota sm WHERE sm.COTACAO = c.CODIGO), 0))`,
	// Total dos itens já escolhidos (valor_cota.MARCADO, que o desktop também usa)
	totalEscolhido: () => `(SELECT SUM(pe.QUANTIDADE * (ve.VALOR - ve.DESCONTO) * (1 + COALESCE((SELECT ri.PERC_IPI FROM ${P()}_principal.cotacao_resposta_item ri
		WHERE ri.COTACAO = ve.COTACAO AND ri.FORNECEDOR = ve.FORNECEDOR AND ri.PROD_SERV = 'P' AND ri.COD_PROD_SERV = ve.COD_PROD_SERV), 0) / 100))
		FROM ${P()}_principal.valor_cota ve JOIN ${P()}_principal.pro_cota pe ON pe.COTACAO = ve.COTACAO AND pe.PRODUTO = ve.COD_PROD_SERV
		WHERE ve.COTACAO = c.CODIGO AND ve.PROD_SERV = 'P' AND ve.MARCADO = 'S' AND ve.VALOR > 0)`,
};
const ITENS = () => `SELECT 1 FROM ${P()}_principal.pro_cota pi WHERE pi.COTACAO = c.CODIGO`;
const FORNECEDORES = () => `SELECT 1 FROM ${P()}_principal.for_cota fc WHERE fc.COTACAO = c.CODIGO`;
const nomeColaborador = (coluna) => `(SELECT COALESCE(NULLIF(TRIM(t.NOME), ''), t.APELIDO) FROM ${P()}_publico.cad_vend t WHERE t.CODIGO = ${coluna} AND ${coluna} > 0)`;

/** Campos do filtro avançado. */
function campos() {
	const pub = `${P()}_publico`;
	return {
		// Identificação
		codigo: { rotulo: 'Número', grupo: 'Identificação', tipo: 'numero', sql: 'c.CODIGO' },
		situacao: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'c.SITUACAO' },
		filial: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'lista', sql: 'c.FILIAL', semValor: '(c.FILIAL = 0)' },
		comprador: { rotulo: 'Comprador', grupo: 'Identificação', tipo: 'lista', sql: 'c.COMPRADOR', semValor: '(c.COMPRADOR = 0)' },
		setor: { rotulo: 'Setor de estoque', grupo: 'Identificação', tipo: 'lista', sql: 'c.SETOR', semValor: '(c.SETOR = 0)' },
		centro_custo: { rotulo: 'Centro de custo', grupo: 'Identificação', tipo: 'lista', sql: 'c.CENTRO_CUSTO', semValor: '(c.CENTRO_CUSTO = 0)' },
		observacoes: { rotulo: 'Observação interna', grupo: 'Identificação', tipo: 'texto', sql: 'c.OBSERVACOES' },
		mensagem: { rotulo: 'Mensagem ao fornecedor', grupo: 'Identificação', tipo: 'texto', sql: 'cp.MENSAGEM_FORNECEDOR' },
		feita_na_web: { rotulo: 'Criada no MaestriaTech', grupo: 'Identificação', tipo: 'sn', sql: "IF(cp.CRIADO_EM IS NOT NULL, 'S', 'N')" },

		// Produtos
		produto: {
			rotulo: 'Contém o produto', grupo: 'Produtos', tipo: 'lista', sql: 'c.CODIGO',
			busca: { endpoint: '/produto/cadastro', titulo: 'Selecionar produto' },
			get emLista() { return (valores) => `EXISTS (${ITENS()} AND pi.PRODUTO IN (${valores}))`; },
			get semValor() { return `(NOT EXISTS (${ITENS()}))`; },
		},
		grupo_produto: {
			rotulo: 'Contém produto do grupo', grupo: 'Produtos', tipo: 'lista', sql: 'c.CODIGO',
			get emLista() { return (valores) => `EXISTS (${ITENS()} AND pi.PRODUTO IN (SELECT pr.CODIGO FROM ${pub}.cad_prod pr WHERE pr.GRUPO IN (${valores})))`; },
			get semValor() { return `(NOT EXISTS (${ITENS()}))`; },
		},
		itens: { rotulo: 'Quantidade de itens', grupo: 'Produtos', tipo: 'numero', get sql() { return SQL.itens(); } },
		com_solicitacao: { rotulo: 'Tem item de solicitação de compra', grupo: 'Produtos', tipo: 'sn', get sql() { return `IF(EXISTS (${ITENS()} AND pi.LIG_ID_SOLICITACAO > 0), 'S', 'N')`; } },
		tem_sem_cadastro: { rotulo: 'Tem item sem cadastro (a cadastrar ou associar)', grupo: 'Produtos', tipo: 'sn', get sql() { return `IF(${SQL.semCadastro()} > 0, 'S', 'N')`; } },
		itens_sem_cadastro: { rotulo: 'Quantidade de itens sem cadastro', grupo: 'Produtos', tipo: 'numero', get sql() { return SQL.semCadastro(); } },
		descricao_sem_cadastro: {
			rotulo: 'Descrição do item sem cadastro', grupo: 'Produtos', tipo: 'texto',
			get sql() { return `(SELECT GROUP_CONCAT(id.DESCRICAO SEPARATOR ' | ') FROM ${P()}_principal.cotacao_item_sem_cadastro id WHERE id.COTACAO = c.CODIGO)`; },
		},

		// Fornecedores
		fornecedor: {
			rotulo: 'Fornecedor convidado', grupo: 'Fornecedores', tipo: 'lista', sql: 'c.CODIGO',
			busca: { endpoint: '/fornecedor/', titulo: 'Selecionar fornecedor' },
			get emLista() { return (valores) => `EXISTS (${FORNECEDORES()} AND fc.FORNECEDOR IN (${valores}))`; },
			get semValor() { return `(NOT EXISTS (${FORNECEDORES()}))`; },
		},
		fornecedores: { rotulo: 'Fornecedores convidados', grupo: 'Fornecedores', tipo: 'numero', get sql() { return SQL.fornecedores(); } },
		respondidos: { rotulo: 'Fornecedores que responderam', grupo: 'Fornecedores', tipo: 'numero', get sql() { return SQL.respondidos(); } },
		pendentes: { rotulo: 'Fornecedores sem resposta', grupo: 'Fornecedores', tipo: 'numero', get sql() { return `(${SQL.fornecedores()} - ${SQL.respondidos()})`; } },

		// Valores e orçamentos
		melhor_total: { rotulo: 'Melhor total (menor preço por item)', grupo: 'Valores e orçamentos', tipo: 'numero', unidade: 'R$', get sql() { return `COALESCE(${SQL.melhorTotal()}, 0)`; } },
		total_escolhido: { rotulo: 'Total dos itens escolhidos', grupo: 'Valores e orçamentos', tipo: 'numero', unidade: 'R$', get sql() { return `COALESCE(${SQL.totalEscolhido()}, 0)`; } },
		tem_orcamento: { rotulo: 'Já gerou orçamento', grupo: 'Valores e orçamentos', tipo: 'sn', get sql() { return `IF(${SQL.orcamentos()} > 0, 'S', 'N')`; } },
		orcamento: { rotulo: 'Nº do orçamento gerado', grupo: 'Valores e orçamentos', tipo: 'numero', get sql() { return `(SELECT MAX(fc.ORCAMENTO) FROM ${P()}_principal.for_cota fc WHERE fc.COTACAO = c.CODIGO)`; } },

		// Datas
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'c.DATA_CADASTRO' },
		prazo_resposta: {
			rotulo: 'Prazo para resposta', grupo: 'Datas', tipo: 'data', sql: 'DATE(cp.PRAZO_RESPOSTA)',
			especiais: { vencido: { rotulo: 'vencido com fornecedor sem resposta', get sql() { return `c.SITUACAO = 'EA' AND cp.PRAZO_RESPOSTA < NOW() AND ${SQL.respondidos()} < ${SQL.fornecedores()}`; } } },
		},
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): numero_cotacao, prazo, respostas, orcamentos e situacao.
 */
function colunas() {
	return {
		numero: { rotulo: 'Nº / data', tipo: 'numero_cotacao', fixa: true, padrao: true, dado: 'codigo', ordem: 'codigo' },
		comprador: { rotulo: 'Comprador', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'comprador_nome', ordem: 'comprador' },
		empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'empresa', ordem: 'empresa' },
		prazo_resposta: { rotulo: 'Prazo p/ resposta', grupo: 'Datas', tipo: 'prazo', padrao: true, dado: 'prazo_resposta', ordem: 'prazo_resposta' },
		itens: { rotulo: 'Itens', grupo: 'Produtos', tipo: 'quantidade', padrao: true, dado: 'itens', ordem: false },
		respostas: { rotulo: 'Respostas', grupo: 'Fornecedores', tipo: 'respostas', padrao: true, dado: 'respondidos', ordem: false },
		melhor_total: { rotulo: 'Melhor total', grupo: 'Valores e orçamentos', tipo: 'moeda', padrao: true, dado: 'melhor_total', ordem: false },
		orcamentos: { rotulo: 'Orçamentos', grupo: 'Valores e orçamentos', tipo: 'orcamentos', padrao: true, dado: 'orcamentos', ordem: false },
		situacao: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },

		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		get itens_sem_cadastro() { return { rotulo: 'Itens sem cadastro', grupo: 'Produtos', tipo: 'quantidade', sql: `NULLIF(${SQL.semCadastro()}, 0)` }; },
		get setor() { return { rotulo: 'Setor de estoque', grupo: 'Identificação', tipo: 'texto', sql: `(SELECT TRIM(s.NOME) FROM ${P()}_principal.setores s WHERE s.CODIGO = c.SETOR AND c.SETOR > 0)` }; },
		get centro_custo() { return { rotulo: 'Centro de custo', grupo: 'Identificação', tipo: 'texto', sql: `(SELECT TRIM(cc.NOME) FROM ${P()}_principal.centro_custo cc WHERE cc.CODIGO = c.CENTRO_CUSTO AND c.CENTRO_CUSTO > 0)` }; },
		get criado_por() { return { rotulo: 'Criada por', grupo: 'Identificação', tipo: 'texto', sql: nomeColaborador('cp.CRIADO_POR') }; },
		fornecedores_qtd: { rotulo: 'Fornecedores', grupo: 'Fornecedores', tipo: 'quantidade', dado: 'fornecedores', ordem: false },
		get pendentes() { return { rotulo: 'Sem resposta', grupo: 'Fornecedores', tipo: 'quantidade', sql: `(${SQL.fornecedores()} - ${SQL.respondidos()})` }; },
		get nomes_fornecedores() {
			return { rotulo: 'Fornecedores convidados', grupo: 'Fornecedores', tipo: 'texto', ordem: false, sql: `(SELECT GROUP_CONCAT(IF(f.NOME_FANTASIA REGEXP '[0-9A-Za-z]', TRIM(f.NOME_FANTASIA), TRIM(f.RAZAO_SOCIAL)) ORDER BY fc.SEQUENCIA SEPARATOR ', ')
				FROM ${P()}_principal.for_cota fc JOIN ${P()}_publico.cad_forn f ON f.CODIGO = fc.FORNECEDOR WHERE fc.COTACAO = c.CODIGO)` };
		},
		get total_escolhido() { return { rotulo: 'Total escolhido', grupo: 'Valores e orçamentos', tipo: 'moeda', sql: `NULLIF(ROUND(COALESCE(${SQL.totalEscolhido()}, 0), 2), 0)` }; },
		observacoes: { rotulo: 'Observação interna', grupo: 'Identificação', tipo: 'texto', sql: "NULLIF(TRIM(c.OBSERVACOES), '')", ordem: false },
		mensagem: { rotulo: 'Mensagem ao fornecedor', grupo: 'Identificação', tipo: 'texto', sql: "NULLIF(TRIM(LEFT(cp.MENSAGEM_FORNECEDOR, 200)), '')", ordem: false },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Prazo vencido com fornecedor sem resposta', definicao: { op: 'E', itens: [{ campo: 'prazo_resposta', operador: 'vencido' }] } },
	{ nome: 'Em aberto com todas as respostas', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['EA'] }, { campo: 'pendentes', operador: 'igual', valor: 0 }, { campo: 'fornecedores', operador: 'maior', valor: 0 }] } },
	{ nome: 'Com item de solicitação de compra', definicao: { op: 'E', itens: [{ campo: 'com_solicitacao', operador: 'sim' }] } },
	{ nome: 'Com item sem cadastro a cadastrar ou associar', definicao: { op: 'E', itens: [{ campo: 'tem_sem_cadastro', operador: 'sim' }] } },
	{ nome: 'Já geraram orçamento', definicao: { op: 'E', itens: [{ campo: 'tem_orcamento', operador: 'sim' }] } },
	{ nome: 'Cadastradas nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'data_cadastro', operador: 'ultimos_dias', valor: 30 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

const doMapa = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));

/** GET /cotacoes_compra/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const pub = `${P()}_publico`;
		const [empresas, colaboradores, setores, centros, grupos] = await Promise.all([
			consultar(`SELECT FILIAL valor, CONCAT(FILIAL, ' - ', COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ)) texto FROM ${P()}_principal.empresas ORDER BY FILIAL`).catch(() => []),
			consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(COALESCE(NULLIF(TRIM(NOME), ''), APELIDO), ' (inativo)'), COALESCE(NULLIF(TRIM(NOME), ''), APELIDO)) texto
				FROM ${pub}.cad_vend WHERE COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) <> '' ORDER BY ATIVO = 'N', 2`).catch(() => []),
			consultar(`SELECT CODIGO valor, CONCAT(CODIGO, ' - ', TRIM(NOME)) texto FROM ${P()}_principal.setores ORDER BY NOME`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${P()}_principal.centro_custo ORDER BY NOME`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${pub}.cad_pgru ORDER BY NOME`).catch(() => []),
		]);
		const opcoes = { situacao: doMapa(SITUACOES), filial: empresas, comprador: colaboradores, setor: setores, centro_custo: centros, grupo_produto: grupos };
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de cotações de compra:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, SQL, RESPONDEU };
