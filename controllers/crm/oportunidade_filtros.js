const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid de CRM > Oportunidades (190 - CRM Lista de Oportunidades; TFRM_ConsultaOportunidade
 * do SAX desktop). Apelidos da listagem (controllers/crm/oportunidade.js): o = oportunidade, cli = cliente (cad_clie),
 * est = estratégia, fa = fase (cad_status), st = status da oportunidade, col = colaborador e resp = responsável (cad_vend),
 * ev = evento (crm_eventos). Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const PRI = bancoEmpresa.banco('principal');
const PUB = bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT });

const data = (coluna) => `NULLIF(${coluna}, '0000-00-00')`;
const TERMINO_EFETIVO = `IF(o.DATA_TERMINO_EFETIVO > '1900-01-01', DATE(o.DATA_TERMINO_EFETIVO), NULL)`;
const FASE_ENCERRA = `UPPER(COALESCE(fa.ENCERRA_ESTRATEGIA, 'False')) = 'TRUE'`;
// Encerrada: com término efetivo, numa fase que encerra a estratégia ou com um status que encerra a oportunidade
const ENCERRADA = `IF(o.DATA_TERMINO_EFETIVO > '1900-01-01' OR ${FASE_ENCERRA} OR COALESCE(st.SITUACAO_INTERNA, 0) = 1, 'S', 'N')`;
const TOTAL_PRODUTOS = () => `COALESCE((SELECT SUM((p.QUANTIDADE * p.VALOR_UNITARIO) - p.VALOR_DESCONTO) FROM ${PRI}.crm_oportunidade_produto p WHERE p.LIG_ID_OPORTUNIDADE = o.ID_OPORTUNIDADE), 0)`;
const TOTAL_SERVICOS = () => `COALESCE((SELECT SUM(s.VALOR_UNITARIO - s.VALOR_DESCONTO) FROM ${PRI}.crm_oportunidade_servico s WHERE s.LIG_ID_OPORTUNIDADE = o.ID_OPORTUNIDADE), 0)`;
const TOTAL = () => `ROUND(${TOTAL_PRODUTOS()} + ${TOTAL_SERVICOS()}, 2)`;
const QTD_PRODUTOS = () => `(SELECT COUNT(*) FROM ${PRI}.crm_oportunidade_produto p WHERE p.LIG_ID_OPORTUNIDADE = o.ID_OPORTUNIDADE)`;
const QTD_SERVICOS = () => `(SELECT COUNT(*) FROM ${PRI}.crm_oportunidade_servico s WHERE s.LIG_ID_OPORTUNIDADE = o.ID_OPORTUNIDADE)`;
const QTD_CONCORRENTES = () => `(SELECT COUNT(*) FROM ${PRI}.crm_oportunidade_concorrencia c WHERE c.LIG_ID_OPORTUNIDADE = o.ID_OPORTUNIDADE)`;
const MENOR_PROPOSTA = () => `(SELECT MIN(NULLIF(c.VALOR_PROPOSTA, 0)) FROM ${PRI}.crm_oportunidade_concorrencia c WHERE c.LIG_ID_OPORTUNIDADE = o.ID_OPORTUNIDADE)`;
const QTD_PEDIDOS = () => `(SELECT COUNT(*) FROM ${PRI}.cad_orca ped WHERE ped.CRM = o.ID_OPORTUNIDADE)`;
const QTD_NOTAS = () => `(SELECT COUNT(*) FROM ${PRI}.crm_oportunidade_auditoria n WHERE n.LIG_ID_OPORTUNIDADE = o.ID_OPORTUNIDADE AND n.REGISTRO = 'False')`;
const ULTIMA_NOTA = () => `(SELECT MAX(n.DATA_REGISTRO) FROM ${PRI}.crm_oportunidade_auditoria n WHERE n.LIG_ID_OPORTUNIDADE = o.ID_OPORTUNIDADE AND n.REGISTRO = 'False')`;
const nomeVend = (a) => `TRIM(COALESCE(NULLIF(TRIM(${a}.APELIDO), ''), ${a}.NOME))`;
const DIAS_ABERTA = `IF(${ENCERRADA} = 'S', NULL, DATEDIFF(CURDATE(), ${data('o.DATA_INICIO')}))`;
const ATRASADA = `IF(${ENCERRADA} = 'N' AND o.DATA_TERMINO > '1900-01-01' AND o.DATA_TERMINO < CURDATE(), 'S', 'N')`;

const PROBABILIDADES = [{ valor: 'QUENTE', texto: 'Quente' }, { valor: 'MEDIA', texto: 'Média' }, { valor: 'FRIA', texto: 'Fria' }];

const CAMPOS = () => ({
	descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'o.DESCRICAO' },
	codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'o.ID_OPORTUNIDADE' },
	observacao: { rotulo: 'Observação', grupo: 'Identificação', tipo: 'texto', sql: 'o.OBSERVACAO' },
	encerrada: { rotulo: 'Encerrada', grupo: 'Situação', tipo: 'sn', sql: ENCERRADA },
	atrasada: { rotulo: 'Aberta com o término previsto vencido', grupo: 'Situação', tipo: 'sn', sql: ATRASADA },
	probabilidade: { rotulo: 'Probabilidade', grupo: 'Situação', tipo: 'lista', sql: 'UPPER(o.PROBABILIDADE)' },
	status: { rotulo: 'Status', grupo: 'Situação', tipo: 'lista', sql: 'o.STATUS_OPORTUNIDADE_ID' },
	estrategia: { rotulo: 'Estratégia', grupo: 'Estratégia', tipo: 'lista', sql: 'o.LIG_ID_ESTRATEGIA' },
	fase: { rotulo: 'Fase', grupo: 'Estratégia', tipo: 'lista', sql: 'o.LIG_ID_FASE' },
	empresa: { rotulo: 'Empresa (da estratégia)', grupo: 'Estratégia', tipo: 'lista', sql: 'est.LIG_ID_EMPRESA' },
	cliente_nome: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'texto', sql: `CONCAT_WS(' ', cli.NOME, cli.APELIDO)` },
	cliente: { rotulo: 'Código do cliente', grupo: 'Cliente', tipo: 'numero', sql: 'o.LIG_ID_PESSOA' },
	cliente_cidade: { rotulo: 'Cidade do cliente', grupo: 'Cliente', tipo: 'texto', sql: 'cli.CIDADE' },
	cliente_uf: { rotulo: 'UF do cliente', grupo: 'Cliente', tipo: 'texto', sql: 'cli.ESTADO' },
	colaborador: { rotulo: 'Colaborador', grupo: 'Pessoas', tipo: 'lista', sql: 'o.LIG_ID_COLABORADOR' },
	responsavel: { rotulo: 'Responsável', grupo: 'Pessoas', tipo: 'lista', sql: 'o.COLABORADOR_RESPONSAVEL_ID' },
	evento: { rotulo: 'Evento', grupo: 'Origem', tipo: 'lista', sql: 'o.LIG_ID_EVENTO' },
	midia: { rotulo: 'Mídia (do evento)', grupo: 'Origem', tipo: 'lista', sql: 'ev.id_midia' },
	campanha: { rotulo: 'Campanha (do evento)', grupo: 'Origem', tipo: 'lista', sql: 'ev.id_campanha' },
	data_inicio: { rotulo: 'Início', grupo: 'Datas', tipo: 'data', sql: data('o.DATA_INICIO') },
	data_termino: { rotulo: 'Previsão de término', grupo: 'Datas', tipo: 'data', sql: data('o.DATA_TERMINO') },
	data_termino_efetivo: { rotulo: 'Término efetivo', grupo: 'Datas', tipo: 'data', sql: TERMINO_EFETIVO },
	data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: data('o.DATA_CADASTRO') },
	data_alteracao: { rotulo: 'Data da última alteração', grupo: 'Datas', tipo: 'data', sql: data('o.DATA_ALTERACAO') },
	dias_aberta: { rotulo: 'Dias em aberto', grupo: 'Datas', tipo: 'numero', sql: DIAS_ABERTA },
	total: { rotulo: 'Valor total', grupo: 'Valores', tipo: 'numero', sql: TOTAL() },
	total_produtos: { rotulo: 'Total dos produtos', grupo: 'Valores', tipo: 'numero', sql: `ROUND(${TOTAL_PRODUTOS()}, 2)` },
	total_servicos: { rotulo: 'Total dos serviços', grupo: 'Valores', tipo: 'numero', sql: `ROUND(${TOTAL_SERVICOS()}, 2)` },
	qtd_produtos: { rotulo: 'Quantidade de produtos', grupo: 'Itens', tipo: 'numero', sql: QTD_PRODUTOS() },
	qtd_servicos: { rotulo: 'Quantidade de serviços', grupo: 'Itens', tipo: 'numero', sql: QTD_SERVICOS() },
	produto: {
		rotulo: 'Tem o produto (código)', grupo: 'Itens', tipo: 'numero',
		sql: `(SELECT p.LIG_ID_PRODUTO FROM ${PRI}.crm_oportunidade_produto p WHERE p.LIG_ID_OPORTUNIDADE = o.ID_OPORTUNIDADE LIMIT 1)`,
	},
	concorrentes: { rotulo: 'Quantidade de concorrentes', grupo: 'Concorrentes', tipo: 'numero', sql: QTD_CONCORRENTES() },
	menor_proposta: { rotulo: 'Menor proposta de concorrente', grupo: 'Concorrentes', tipo: 'numero', sql: MENOR_PROPOSTA() },
	pedidos: { rotulo: 'Orçamentos/pedidos gerados', grupo: 'Pedidos', tipo: 'numero', sql: QTD_PEDIDOS() },
	notas: { rotulo: 'Quantidade de notas', grupo: 'Notas', tipo: 'numero', sql: QTD_NOTAS() },
	ultima_nota: { rotulo: 'Data da última nota', grupo: 'Notas', tipo: 'data', sql: ULTIMA_NOTA() },
});

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front, crm/oportunidades/utils/listagem.js): codigo, oportunidade
 * (descrição em destaque com o cliente), fase (fase com a cor do Status), status (selo com a cor), probabilidade (selo)
 * e situacao (selo Aberta/Encerrada).
 */
const COLUNAS = () => ({
	codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
	oportunidade: { rotulo: 'Oportunidade', grupo: 'Identificação', tipo: 'oportunidade', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
	cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'texto', dado: 'cliente_nome', ordem: 'cliente' },
	cliente_cidade: { rotulo: 'Cidade / UF', grupo: 'Cliente', tipo: 'texto', sql: `CONCAT_WS(' / ', NULLIF(TRIM(cli.CIDADE), ''), NULLIF(TRIM(cli.ESTADO), ''))` },
	estrategia: { rotulo: 'Estratégia', grupo: 'Estratégia', tipo: 'texto', dado: 'estrategia_nome', ordem: 'estrategia' },
	fase: { rotulo: 'Fase', grupo: 'Estratégia', tipo: 'fase', padrao: true, dado: 'fase_nome', ordem: 'fase' },
	status: { rotulo: 'Status', grupo: 'Situação', tipo: 'status', padrao: true, dado: 'status_nome', ordem: 'status' },
	probabilidade: { rotulo: 'Probabilidade', grupo: 'Situação', tipo: 'probabilidade', padrao: true, dado: 'probabilidade', ordem: 'probabilidade' },
	colaborador: { rotulo: 'Colaborador', grupo: 'Pessoas', tipo: 'texto', padrao: true, dado: 'colaborador_nome', ordem: 'colaborador' },
	responsavel: { rotulo: 'Responsável', grupo: 'Pessoas', tipo: 'texto', dado: 'responsavel_nome', ordem: 'responsavel' },
	evento: { rotulo: 'Evento', grupo: 'Origem', tipo: 'texto', dado: 'evento_nome', ordem: 'evento' },
	data_inicio: { rotulo: 'Início', grupo: 'Datas', tipo: 'data', dado: 'data_inicio', ordem: 'data_inicio' },
	data_termino: { rotulo: 'Previsão de término', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_termino', ordem: 'data_termino' },
	data_termino_efetivo: { rotulo: 'Término efetivo', grupo: 'Datas', tipo: 'data', dado: 'data_termino_efetivo', ordem: 'data_termino_efetivo' },
	dias_aberta: { rotulo: 'Dias em aberto', grupo: 'Datas', tipo: 'numero', sql: DIAS_ABERTA },
	data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
	data_alteracao: { rotulo: 'Última alteração', grupo: 'Datas', tipo: 'data', dado: 'data_alteracao', ordem: 'data_alteracao' },
	total_produtos: { rotulo: 'Produtos (R$)', grupo: 'Valores', tipo: 'moeda', dado: 'total_produtos', ordem: 'total_produtos' },
	total_servicos: { rotulo: 'Serviços (R$)', grupo: 'Valores', tipo: 'moeda', dado: 'total_servicos', ordem: 'total_servicos' },
	total: { rotulo: 'Total (R$)', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'total', ordem: 'total' },
	concorrentes: { rotulo: 'Concorrentes', grupo: 'Concorrentes', tipo: 'numero', sql: QTD_CONCORRENTES() },
	menor_proposta: { rotulo: 'Menor proposta (R$)', grupo: 'Concorrentes', tipo: 'moeda', sql: MENOR_PROPOSTA() },
	pedidos: { rotulo: 'Pedidos gerados', grupo: 'Pedidos', tipo: 'numero', sql: QTD_PEDIDOS() },
	ultima_nota: { rotulo: 'Última nota', grupo: 'Notas', tipo: 'data', sql: ULTIMA_NOTA() },
	situacao: { rotulo: 'Situação', grupo: 'Situação', tipo: 'situacao', padrao: true, dado: 'encerrada', ordem: 'encerrada' },
});

const ATALHOS = [
	{ nome: 'Abertas com o término vencido', definicao: { op: 'E', itens: [{ campo: 'atrasada', operador: 'sim' }] } },
	{ nome: 'Quentes em aberto', definicao: { op: 'E', itens: [{ campo: 'probabilidade', operador: 'em', valor: ['QUENTE'] }, { campo: 'encerrada', operador: 'nao' }] } },
	{ nome: 'Sem produtos nem serviços', definicao: { op: 'E', itens: [{ campo: 'total', operador: 'igual', valor: 0 }] } },
	{ nome: 'Com concorrentes', definicao: { op: 'E', itens: [{ campo: 'concorrentes', operador: 'maior', valor: 0 }] } },
	{ nome: 'Sem responsável', definicao: { op: 'E', itens: [{ campo: 'responsavel', operador: 'vazio' }] } },
];

/** Quem consulta a tela vê todos os campos (nenhum é restrito por permissão ou integração). */
async function permitido() {
	return () => true;
}

/** Listas das opções (filtros da tela, filtro avançado e cadastro). */
async function listas(req) {
	const condicaoEmpresa = await filiais.condicao(req, 'e.LIG_ID_EMPRESA');
	const [estrategias, fases, status, colaboradores, eventos, midias, campanhas, empresas] = await Promise.all([
		consultar(`SELECT e.ID_ESTRATEGIA valor, IF(UPPER(COALESCE(e.SITUACAO, 'True')) = 'FALSE', CONCAT(TRIM(e.DESCRICAO), ' (inativa)'), TRIM(e.DESCRICAO)) texto,
			IF(UPPER(COALESCE(e.SITUACAO, 'True')) = 'FALSE', 'N', 'S') ativo, e.LIG_ID_EMPRESA empresa
			FROM ${PRI}.crm_estrategia e WHERE 1 = 1${condicaoEmpresa} ORDER BY UPPER(COALESCE(e.SITUACAO, 'True')) = 'FALSE', e.DESCRICAO`).catch(() => []),
		consultar(`SELECT DISTINCT st.CODIGO valor, TRIM(st.DESCRICAO) texto FROM ${PRI}.crm_estrategia_fase f JOIN ${PUB}.cad_status st ON st.CODIGO = f.LIG_ID_FASE ORDER BY st.DESCRICAO`).catch(() => []),
		consultar(`SELECT ID valor, TRIM(NOME_EXTERNO) texto, SITUACAO_INTERNA encerra, COR cor FROM ${PRI}.status_oportunidade_crm ORDER BY SITUACAO_INTERNA, NOME_EXTERNO`).catch(() => []),
		consultar(`SELECT CODIGO valor, IF(COALESCE(ATIVO, 'S') = 'N', CONCAT(${nomeVend('v')}, ' (inativo)'), ${nomeVend('v')}) texto
			FROM ${PUB}.cad_vend v ORDER BY COALESCE(ATIVO, 'S') = 'N', ${nomeVend('v')}`).catch(() => []),
		consultar(`SELECT id valor, IF(COALESCE(ativo, 1) = 0, CONCAT(TRIM(descricao), ' (inativo)'), TRIM(descricao)) texto, IF(COALESCE(ativo, 1) = 0, 'N', 'S') ativo
			FROM ${PRI}.crm_eventos ORDER BY COALESCE(ativo, 1) = 0, descricao`).catch(() => []),
		consultar(`SELECT id valor, TRIM(descricao) texto FROM ${PRI}.crm_midias ORDER BY descricao`).catch(() => []),
		consultar(`SELECT id valor, TRIM(descricao) texto FROM ${PRI}.crm_campanhas ORDER BY descricao`).catch(() => []),
		consultar(`SELECT FILIAL valor, CONCAT(FILIAL, ' - ', TRIM(COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL))) texto
			FROM ${PRI}.empresas WHERE 1 = 1${await filiais.condicao(req, 'FILIAL')} ORDER BY FILIAL`).catch(() => []),
	]);
	return { estrategias, fases, status, colaboradores, eventos, midias, campanhas, empresas };
}

/** GET /crm_oportunidade/filtros — campos, operadores e filtros prontos. */
async function catalogo(req, res) {
	try {
		const l = await listas(req);
		const opcoes = {
			probabilidade: PROBABILIDADES, status: l.status.map(({ valor, texto }) => ({ valor, texto })),
			estrategia: l.estrategias.map(({ valor, texto }) => ({ valor, texto })), fase: l.fases, empresa: l.empresas,
			colaborador: l.colaboradores, responsavel: l.colaboradores, evento: l.eventos.map(({ valor, texto }) => ({ valor, texto })),
			midia: l.midias, campanha: l.campanhas,
		};
		const campos = catalogoPublico(CAMPOS(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || (c.opcoes && c.opcoes.length));
		res.json({ campos, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros das oportunidades:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = {
	campos: CAMPOS, colunas: COLUNAS, permitido, catalogo, listas, ATALHOS, PROBABILIDADES,
	data, nomeVend, ENCERRADA, ATRASADA, FASE_ENCERRA, TERMINO_EFETIVO, TOTAL, TOTAL_PRODUTOS, TOTAL_SERVICOS,
};
