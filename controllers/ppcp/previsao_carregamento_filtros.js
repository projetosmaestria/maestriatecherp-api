const { QueryTypes } = require('sequelize');
const dbProducao = require('../../databases/sq_producao');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const projetoFiltros = require('../geral/projeto_filtros');

/*
 * PPCP > Previsão de carregamento (1028): consulta base, filtro avançado e colunas da grid de itens.
 *
 * Uma linha por item do pedido de venda (pro_orca) dos pedidos que têm ordem de produção (ped_prod). O item se liga às
 * OPs do mesmo pedido pelo produto (ped_prod.ITEM não é gravado; cada produto aparece uma vez por pedido). As datas da
 * visita técnica, do survey e do projeto vêm do projeto do pedido (cad_orca.ID_PROJETO, script_projeto_vt_survey.sql).
 *
 * Situação do item (nesta ordem):
 *   carregado   todas as etapas CARREGAMENTO das OPs do item foram finalizadas no apontamento
 *   concluido   as demais etapas finalizadas (ou todas as OPs encerradas) e falta carregar
 *   aguardando  pedido sem projeto, ou projeto sem a data da VT, do survey ou do projeto
 *   pendente    os demais (produção em andamento ou item ainda sem OP)
 *
 * Etapa atual do item (etapaAtual, como a coluna "Etapa atual" da planilha de carregamento do Controle de Obras):
 *   Carregado    item carregado
 *   <etapa>      nome da primeira etapa do roteiro não finalizada no apontamento (OPs do item pela ordem do número e,
 *                dentro da OP, pela sequência do roteiro — operacao_producao.SEQUENCIA)
 *   Sem roteiro  nenhuma etapa apontada (OP sem roteiro ou item sem OP), salvo se o item já está concluído
 *   Finalizado   todas as etapas finalizadas
 * Sem percentual: o apontamento registra só a situação de cada etapa (não há quantidade produzida por etapa).
 *
 * Todos os campos e colunas usam o apelido "b" (a linha da consulta base), para o filtro avançado e a ordenação.
 */

const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');
const consultar = (sql, replacements = {}) => dbProducao.query(sql, { type: QueryTypes.SELECT, replacements });

/** Nome da etapa do roteiro que marca o carregamento (operacao_producao.DESCRICAO). */
const ETAPA_CARREGAMENTO = 'CARREGAMENTO';

const SITUACOES = { carregado: 'Carregado', concluido: 'Concluído', aguardando: 'Aguardando informações', pendente: 'Pendente' };
const SITUACOES_PEDIDO = { AI: 'Aprovado', AP: 'Aprovado parcial', FP: 'Faturado parcial', FI: 'Faturado', BM: 'Baixado manualmente', EA: 'Em aberto' };
const REGIOES = {
	Norte: ['AC', 'AM', 'AP', 'PA', 'RO', 'RR', 'TO'],
	Nordeste: ['AL', 'BA', 'CE', 'MA', 'PB', 'PE', 'PI', 'RN', 'SE'],
	'Centro-Oeste': ['DF', 'GO', 'MS', 'MT'],
	Sudeste: ['ES', 'MG', 'RJ', 'SP'],
	Sul: ['PR', 'RS', 'SC'],
};
// Separador do GROUP_CONCAT das etapas pendentes (só a primeira é usada)
const SEPARADOR_ETAPA = '\u001f';
/*
 * Coluna "Projeto" (projetoPlanilha) em SQL, sobre a linha "b": a data do projeto (AAAA-MM-DD; b.data_projeto já vem
 * nula para data vazia ou de preenchimento), "Entregue" para o item carregado ou concluído e "FALTA PROJETO" para os
 * demais. PROJETO_PLANILHA_SITUACAO dá só o caso (data, entregue, falta), usado no filtro avançado.
 */
const PROJETO_PLANILHA_SQL = "CASE WHEN b.data_projeto IS NOT NULL THEN DATE_FORMAT(b.data_projeto, '%Y-%m-%d') WHEN b.situacao IN ('carregado', 'concluido') THEN 'Entregue' ELSE 'FALTA PROJETO' END";
const PROJETO_PLANILHA_SITUACAO = "CASE WHEN b.data_projeto IS NOT NULL THEN 'data' WHEN b.situacao IN ('carregado', 'concluido') THEN 'entregue' ELSE 'falta' END";
const PROJETO_PLANILHA_OPCOES = { data: 'Com a data do projeto', entregue: 'Entregue (sem a data do projeto)', falta: 'FALTA PROJETO' };
const REGIAO = (uf) => `CASE ${Object.entries(REGIOES).map(([r, ufs]) => `WHEN ${uf} IN (${ufs.map((u) => `'${u}'`).join(', ')}) THEN '${r}'`).join(' ')} ELSE NULL END`;
const data = (coluna) => `IF(${coluna} > '1900-01-01', ${coluna}, NULL)`;

/*
 * Consulta base (rodada no banco _producao). comDatas: a base já tem as colunas de VT/survey/projeto em publico.projeto.
 * comCores: a base já tem as cores da marca em publico.redes_grupos (script_redes_cores.sql).
 * comLogo: a base já tem a logo da rede em publico.redes_grupos (script_redes_logo.sql); só "tem logo" e a versão, sem o binário.
 * filial: condição das empresas liberadas sobre o pedido (ex.: ' AND o.FILIAL IN (1,2)').
 */
function base({ comDatas, comCores = false, comLogo = false, filial = '' }) {
	const datasProjeto = comDatas
		? `${data('pj.DATA_VISITA_TECNICA')} data_vt, ${data('pj.DATA_SURVEY')} data_survey, ${data('pj.DATA_PROJETO')} data_projeto`
		: 'NULL data_vt, NULL data_survey, NULL data_projeto';
	const coresRede = comCores
		? "NULLIF(TRIM(rg.COR_FUNDO), '') dealer_cor_fundo, NULLIF(TRIM(rg.COR_TEXTO), '') dealer_cor_texto"
		: 'NULL dealer_cor_fundo, NULL dealer_cor_texto';
	const logoRede = comLogo
		? "IF(rg.LOGO IS NULL, 'N', 'S') rede_tem_logo, IF(rg.LOGO IS NULL, NULL, DATE_FORMAT(rg.LOGO_ALTERADA_EM, '%Y%m%d%H%i%s')) rede_logo_versao"
		: "'N' rede_tem_logo, NULL rede_logo_versao";
	return `
	SELECT x.*,
		CASE
			WHEN x.etapas_carregamento > 0 AND x.carregamento_finalizadas = x.etapas_carregamento THEN 'carregado'
			WHEN x.ops > 0 AND ((x.etapas > 0 AND x.etapas_finalizadas = x.etapas) OR x.ops_encerradas = x.ops) THEN 'concluido'
			WHEN x.projeto_id IS NULL OR x.data_vt IS NULL OR x.data_survey IS NULL OR x.data_projeto IS NULL THEN 'aguardando'
			ELSE 'pendente'
		END situacao,
		IF(x.etapas_carregamento > 0 AND x.carregamento_finalizadas = x.etapas_carregamento, x.data_carregamento, x.data_termino) data_finalizada,
		IF(x.data_programada IS NOT NULL AND x.data_programada < CURDATE()
			AND NOT (x.etapas_carregamento > 0 AND x.carregamento_finalizadas = x.etapas_carregamento), 'S', 'N') atrasado
	FROM (
		SELECT o.CODIGO pedido, COALESCE(NULLIF(NULLIF(TRIM(o.ID_INTERNA), ''), '0'), CAST(o.CODIGO AS CHAR)) pedido_numero, o.FILIAL filial, o.SITUACAO situacao_pedido,
			${data('o.DATA_PEDIDO')} data_pedido, o.CLIENTE cliente_id, TRIM(c.NOME) cliente_nome, NULLIF(TRIM(c.APELIDO), '') cliente_apelido,
			NULLIF(TRIM(c.CIDADE), '') cidade, NULLIF(TRIM(c.ESTADO), '') uf, ${REGIAO('TRIM(c.ESTADO)')} regiao,
			NULLIF(c.REDE_GRUPO, 0) dealer_id, NULLIF(TRIM(rg.NOME), '') dealer, ${coresRede}, ${logoRede},
			pj.ID_PROJETO projeto_id, NULLIF(TRIM(pj.DESCRICAO), '') projeto, ${datasProjeto},
			i.SEQUENCIA sequencia, i.PRODUTO produto, TRIM(pr.DESCRICAO) descricao, NULLIF(TRIM(i.COMPLEMENTO), '') complemento,
			NULLIF(TRIM(i.UNIDADE), '') unidade, i.QUANTIDADE quantidade, NULLIF(TRIM(sg.DESCRICAO), '') tipo,
			NULLIF(pr.GRUPO, 0) grupo_id, NULLIF(pr.SUBGRUPO, 0) subgrupo_id,
			COALESCE(op.ops, 0) ops, op.ops_lista, COALESCE(op.ops_encerradas, 0) ops_encerradas, op.data_programada, op.data_termino,
			COALESCE(op.etapas, 0) etapas, COALESCE(op.etapas_finalizadas, 0) etapas_finalizadas,
			COALESCE(op.etapas_carregamento, 0) etapas_carregamento, COALESCE(op.carregamento_finalizadas, 0) carregamento_finalizadas,
			op.data_carregamento, op.observacoes, op.etapa_pendente
		FROM ${PRI()}.cad_orca o
		JOIN ${PRI()}.pro_orca i ON i.ORCAMENTO = o.CODIGO
		LEFT JOIN ${PUB()}.cad_prod pr ON pr.CODIGO = i.PRODUTO
		LEFT JOIN ${PUB()}.subgrupos sg ON sg.COD_GRUPO = pr.GRUPO AND sg.CODIGO = pr.SUBGRUPO
		LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = o.CLIENTE
		LEFT JOIN ${PUB()}.redes_grupos rg ON rg.CODIGO = c.REDE_GRUPO AND c.REDE_GRUPO > 0
		LEFT JOIN ${PUB()}.projeto pj ON pj.ID_PROJETO = o.ID_PROJETO AND o.ID_PROJETO > 0
		LEFT JOIN (
			SELECT pp.PEDIDO, p.PRODUTO,
				COUNT(DISTINCT p.CODIGO) ops,
				GROUP_CONCAT(DISTINCT p.CODIGO ORDER BY p.CODIGO SEPARATOR ', ') ops_lista,
				COUNT(DISTINCT IF(p.SITUACAO = 'E', p.CODIGO, NULL)) ops_encerradas,
				DATE(MAX(${data('p.PREVISAO')})) data_programada,
				DATE(MAX(${data('p.TERMINO')})) data_termino,
				SUM(a.ID_REGISTRO IS NOT NULL AND NOT e.carregamento) etapas,
				SUM(a.SITUACAO = 'FINALIZADO' AND NOT e.carregamento) etapas_finalizadas,
				SUM(a.ID_REGISTRO IS NOT NULL AND e.carregamento) etapas_carregamento,
				SUM(a.SITUACAO = 'FINALIZADO' AND e.carregamento) carregamento_finalizadas,
				MAX(IF(a.SITUACAO = 'FINALIZADO' AND e.carregamento, ${data('a.DATA_TERMINO')}, NULL)) data_carregamento,
				NULLIF(TRIM(MAX(CAST(p.OBSERVACOES AS CHAR))), '') observacoes,
				SUBSTRING_INDEX(GROUP_CONCAT(IF(e.Id IS NOT NULL AND a.SITUACAO <> 'FINALIZADO', e.etapa, NULL)
					ORDER BY p.CODIGO, e.SEQUENCIA, a.ID_REGISTRO SEPARATOR '${SEPARADOR_ETAPA}'), '${SEPARADOR_ETAPA}', 1) etapa_pendente
			FROM ped_prod pp
			JOIN producoes p ON p.CODIGO = pp.PRODUCAO
			LEFT JOIN apontamento a ON a.PRODUCAO = p.CODIGO
			LEFT JOIN (SELECT Id, SEQUENCIA, COALESCE(NULLIF(TRIM(DESCRICAO), ''), CONCAT('Etapa ', SEQUENCIA)) etapa,
				UPPER(TRIM(DESCRICAO)) = '${ETAPA_CARREGAMENTO}' carregamento FROM operacao_producao) e ON e.Id = a.OPERACAO_PRODUCAO_ID
			GROUP BY pp.PEDIDO, p.PRODUTO
		) op ON op.PEDIDO = o.CODIGO AND op.PRODUTO = i.PRODUTO
		WHERE EXISTS (SELECT 1 FROM ped_prod pp2 WHERE pp2.PEDIDO = o.CODIGO)${filial}
	) x`;
}

/** Campos do filtro avançado (sobre a linha "b" da consulta base). */
function campos() {
	return {
		// Pedido
		pedido: { rotulo: 'Pedido (número ou código)', grupo: 'Pedido', tipo: 'texto', sql: "CONCAT_WS(' ', b.pedido, b.pedido_numero)" },
		data_pedido: { rotulo: 'Data do pedido', grupo: 'Pedido', tipo: 'data', sql: 'b.data_pedido' },
		situacao_pedido: { rotulo: 'Situação do pedido', grupo: 'Pedido', tipo: 'lista', valorTexto: true, sql: 'b.situacao_pedido' },
		filial: { rotulo: 'Empresa', grupo: 'Pedido', tipo: 'lista', sql: 'b.filial' },
		projeto: { rotulo: 'Projeto (descrição)', grupo: 'Pedido', tipo: 'texto', sql: 'b.projeto' },
		// Cliente
		cliente: { rotulo: 'Cliente (nome)', grupo: 'Cliente', tipo: 'texto', sql: "CONCAT_WS(' ', b.cliente_nome, b.cliente_apelido)" },
		cliente_codigo: { rotulo: 'Cliente (código)', grupo: 'Cliente', tipo: 'numero', sql: 'b.cliente_id' },
		dealer: { rotulo: 'Dealer / marca (rede do cliente)', grupo: 'Cliente', tipo: 'lista', sql: 'b.dealer_id', semValor: '(b.dealer_id IS NULL)' },
		cidade: { rotulo: 'Cidade', grupo: 'Cliente', tipo: 'texto', sql: 'b.cidade' },
		uf: { rotulo: 'UF', grupo: 'Cliente', tipo: 'texto', sql: 'b.uf' },
		regiao: { rotulo: 'Região', grupo: 'Cliente', tipo: 'lista', valorTexto: true, sql: 'b.regiao' },
		// Implantação (datas do projeto)
		data_vt: { rotulo: 'Visita técnica (VT)', grupo: 'Implantação', tipo: 'data', sql: 'b.data_vt' },
		data_survey: { rotulo: 'Survey', grupo: 'Implantação', tipo: 'data', sql: 'b.data_survey' },
		data_projeto: { rotulo: 'Projeto concluído', grupo: 'Implantação', tipo: 'data', sql: 'b.data_projeto' },
		projeto_planilha: {
			rotulo: 'Projeto (coluna da grid)', grupo: 'Implantação', tipo: 'lista', valorTexto: true, sql: PROJETO_PLANILHA_SITUACAO,
			ajuda: 'Como a coluna "Projeto": com a data do projeto concluído; sem ela, "Entregue" para o item carregado ou concluído e "FALTA PROJETO" para os demais. Para filtrar pela data, use "Projeto concluído".',
		},
		// Item
		situacao: { rotulo: 'Situação do item', grupo: 'Item', tipo: 'lista', valorTexto: true, sql: 'b.situacao' },
		produto: { rotulo: 'Produto (código)', grupo: 'Item', tipo: 'numero', sql: 'b.produto' },
		descricao: { rotulo: 'Descrição do produto', grupo: 'Item', tipo: 'texto', sql: "CONCAT_WS(' ', b.descricao, b.complemento)" },
		tipo: { rotulo: 'Tipo (subgrupo do produto)', grupo: 'Item', tipo: 'texto', sql: 'b.tipo' },
		quantidade: { rotulo: 'Quantidade', grupo: 'Item', tipo: 'numero', sql: 'b.quantidade' },
		data_programada: { rotulo: 'Data programada', grupo: 'Item', tipo: 'data', sql: 'b.data_programada' },
		data_finalizada: { rotulo: 'Data finalizada', grupo: 'Item', tipo: 'data', sql: 'b.data_finalizada' },
		atrasado: { rotulo: 'Data programada vencida', grupo: 'Item', tipo: 'sn', sql: 'b.atrasado' },
		etapa_atual: {
			rotulo: 'Etapa atual (próxima etapa não finalizada)', grupo: 'Produção', tipo: 'texto', sql: 'b.etapa_pendente',
			ajuda: 'Nome da primeira etapa do roteiro ainda não finalizada no apontamento. Vazio para itens carregados, finalizados ou sem roteiro.',
		},
		ops: { rotulo: 'Ordens de produção do item', grupo: 'Produção', tipo: 'numero', sql: 'b.ops' },
		op: { rotulo: 'Ordens de produção (números)', grupo: 'Produção', tipo: 'texto', sql: 'b.ops_lista', ajuda: 'Números das OPs do item, separados por vírgula.' },
		etapas_pendentes: { rotulo: 'Etapas da produção pendentes', grupo: 'Produção', tipo: 'numero', sql: '(b.etapas - b.etapas_finalizadas)' },
	};
}

/*
 * Colunas da grid de itens. Os dados do pedido (cliente, dealer, VT...) ficam no cabeçalho de cada pedido; as colunas
 * são as do item. Tipos próprios da tela (desenhados no front): situacao, tipo_item, produto, etapas, projeto_planilha.
 */
function colunas() {
	return {
		sequencia: { rotulo: 'Item', grupo: 'Item', tipo: 'numero', padrao: true, dado: 'sequencia', ordem: 'b.sequencia' },
		produto: { rotulo: 'Código', grupo: 'Item', tipo: 'numero', padrao: true, dado: 'produto', ordem: 'b.produto' },
		ops_lista: { rotulo: 'OP', grupo: 'Produção', tipo: 'texto', padrao: true, dado: 'ops_lista', ordem: 'b.ops_lista' },
		projeto_planilha: { rotulo: 'Projeto', grupo: 'Implantação', tipo: 'projeto_planilha', padrao: true, dado: 'projeto_planilha', ordem: PROJETO_PLANILHA_SQL },
		tipo: { rotulo: 'Tipo', grupo: 'Item', tipo: 'tipo_item', padrao: true, dado: 'tipo', ordem: 'b.tipo' },
		descricao: { rotulo: 'Descrição', grupo: 'Item', tipo: 'produto', fixa: true, padrao: true, dado: 'descricao', ordem: 'b.descricao' },
		unidade: { rotulo: 'UM', grupo: 'Item', tipo: 'texto', padrao: true, dado: 'unidade', ordem: 'b.unidade' },
		quantidade: { rotulo: 'Qtd.', grupo: 'Item', tipo: 'quantidade', padrao: true, dado: 'quantidade', ordem: 'b.quantidade' },
		etapa_atual: { rotulo: 'Etapa atual', grupo: 'Produção', tipo: 'texto', padrao: true, dado: 'etapa_atual', ordem: 'b.etapa_pendente' },
		data_programada: { rotulo: 'Data programada', grupo: 'Item', tipo: 'data', padrao: true, dado: 'data_programada', ordem: 'b.data_programada' },
		data_finalizada: { rotulo: 'Data finalizada', grupo: 'Item', tipo: 'data', padrao: true, dado: 'data_finalizada', ordem: 'b.data_finalizada' },
		situacao: { rotulo: 'Situação', grupo: 'Item', tipo: 'situacao', fixa: true, padrao: true, dado: 'situacao', ordem: 'b.situacao' },
		observacoes: { rotulo: 'Observações', grupo: 'Produção', tipo: 'texto', padrao: true, dado: 'observacoes', ordem: 'b.observacoes' },
		etapas: { rotulo: 'Etapas finalizadas', grupo: 'Produção', tipo: 'etapas', dado: 'etapas_finalizadas', ordem: 'b.etapas_finalizadas' },
		complemento: { rotulo: 'Complemento', grupo: 'Item', tipo: 'texto', dado: 'complemento', ordem: 'b.complemento' },
		data_carregamento: { rotulo: 'Carregado em', grupo: 'Produção', tipo: 'data', dado: 'data_carregamento', ordem: 'b.data_carregamento' },
	};
}

const ATALHOS = [
	{ nome: 'Itens com a data programada vencida', definicao: { op: 'E', itens: [{ campo: 'atrasado', operador: 'sim' }] } },
	{ nome: 'Concluídos, aguardando o carregamento', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['concluido'] }] } },
	{ nome: 'Aguardando informações do projeto (VT, survey ou projeto)', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['aguardando'] }] } },
	{ nome: 'Itens sem ordem de produção', definicao: { op: 'E', itens: [{ campo: 'ops', operador: 'igual', valor: 0 }] } },
	{ nome: 'Pedidos sem projeto', definicao: { op: 'E', itens: [{ campo: 'projeto', operador: 'vazio' }] } },
];

/** Etapa atual do item (ver o comentário do topo). */
function etapaAtual(item) {
	if (item.situacao === 'carregado') return 'Carregado';
	if (item.etapa_pendente) return String(item.etapa_pendente);
	const apontadas = (Number(item.etapas) || 0) + (Number(item.etapas_carregamento) || 0);
	if (!apontadas && item.situacao !== 'concluido') return 'Sem roteiro';
	return 'Finalizado';
}

/*
 * Coluna "Projeto" da planilha de carregamento (projXl do Controle de Obras, sem o "Item padrão", que o SAX Web não
 * tem): a data do projeto do pedido; sem ela, "Entregue" para o item carregado ou concluído e "FALTA PROJETO" para os
 * demais (pedido sem projeto ou projeto sem a data). Devolve a data (AAAA-MM-DD) ou o texto.
 */
function projetoPlanilha(item) {
	const valor = item.data_projeto;
	const dataProjeto = valor instanceof Date ? valor.toISOString().slice(0, 10) : String(valor || '').slice(0, 10);
	if (/^\d{4}-\d{2}-\d{2}$/.test(dataProjeto) && dataProjeto > '1900-01-01') return dataProjeto;
	if (item.situacao === 'carregado' || item.situacao === 'concluido') return 'Entregue';
	return 'FALTA PROJETO';
}

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** Opções das listas: empresas liberadas, redes (dealers), regiões, situações. */
async function opcoes(req) {
	const [empresas, dealers] = await Promise.all([
		consultar(`SELECT FILIAL valor, CONCAT(FILIAL, ' - ', COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ)) texto FROM ${PRI()}.empresas WHERE 1 = 1${await filiais.condicao(req, 'FILIAL')} ORDER BY FILIAL`).catch(() => []),
		consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${PUB()}.redes_grupos WHERE TRIM(NOME) <> '' ORDER BY ATIVO = 'N', NOME`).catch(() => []),
	]);
	const lista = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));
	return {
		filial: empresas, dealer: dealers,
		situacao: lista(SITUACOES), situacao_pedido: lista(SITUACOES_PEDIDO), projeto_planilha: lista(PROJETO_PLANILHA_OPCOES),
		regiao: Object.keys(REGIOES).map((r) => ({ valor: r, texto: r })),
	};
}

/** GET /previsao_carregamento/filtros — campos, operadores, filtros prontos e as listas dos filtros rápidos. */
async function catalogo(req, res) {
	try {
		const listas = await opcoes(req);
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (listas[c.campo] ? { ...c, opcoes: listas[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS, dealers: listas.dealer, empresas: listas.filial, datas_projeto: await projetoFiltros.temDatasImplantacao() });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros da previsão de carregamento:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { base, campos, colunas, permitido, catalogo, etapaAtual, projetoPlanilha, PROJETO_PLANILHA_SQL, PROJETO_PLANILHA_SITUACAO, SITUACOES, SITUACOES_PEDIDO, REGIOES, ETAPA_CARREGAMENTO };
