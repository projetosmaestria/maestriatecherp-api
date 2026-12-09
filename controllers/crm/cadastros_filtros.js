const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid das listagens de CRM e BI > Cadastros do CRM: Mídias (197), Campanhas (196) e
 * Eventos (195), cadastros do módulo CRM do desktop (tabelas crm_midias, crm_campanhas e crm_eventos do banco principal).
 * Apelidos usados nas listagens (controllers/crm/cadastros.js): m = mídia, c = campanha, e = evento (com mm = mídia
 * e cc = campanha do evento). Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 *
 * Itens marcados com `rdstation: true` só existem com a integração RD Station ativa em alguma empresa liberada ao
 * usuário (campo "Tag RD Station" do evento).
 */

const PRI = bancoEmpresa.banco('principal');
const PUB = bancoEmpresa.banco('publico');

// Datas do desktop (datetime; "0000-00-00" vale como vazia)
const data = (coluna) => `DATE(NULLIF(${coluna}, '0000-00-00 00:00:00'))`;
const ativo = (alias) => `IF(COALESCE(${alias}.ativo, 1) = 0, 'N', 'S')`;
const integracaoAntiga = (alias) => `IF(COALESCE(${alias}.SAXWEB_ID, 0) <> 0, 'S', 'N')`;

// Contagens de uso (as colunas de vínculo de leads e oportunidades têm índice; clientes, orçamentos e notas não)
const EVENTOS_DA = (coluna, alias) => `(SELECT COUNT(*) FROM ${PRI}.crm_eventos ev WHERE ev.${coluna} = ${alias}.id)`;
const EVENTOS_ATIVOS_DA = (coluna, alias) => `(SELECT COUNT(*) FROM ${PRI}.crm_eventos ev WHERE ev.${coluna} = ${alias}.id AND COALESCE(ev.ativo, 1) <> 0)`;
const CLIENTES = (coluna, alias) => `(SELECT COUNT(*) FROM ${PUB}.cad_clie cl WHERE cl.${coluna} = ${alias}.id)`;
const LEADS = () => `(SELECT COUNT(*) FROM ${PRI}.crm_lead l WHERE l.LIG_ID_EVENTO = e.id)`;
const OPORTUNIDADES = () => `(SELECT COUNT(*) FROM ${PRI}.crm_oportunidade o WHERE o.LIG_ID_EVENTO = e.id)`;
const ORCAMENTOS = (coluna, alias) => `(SELECT COUNT(*) FROM ${PRI}.cad_orca o WHERE o.${coluna} = ${alias}.id)`;

// Vigência pelas datas: em andamento hoje, futura (ainda não começou) ou encerrada
const VIGENCIA = (alias) => `CASE WHEN ${data(`${alias}.data_final`)} < CURDATE() THEN 'encerrado' WHEN ${data(`${alias}.data_inicial`)} > CURDATE() THEN 'futuro' ELSE 'vigente' END`;
const VIGENCIAS = [{ valor: 'vigente', texto: 'Em andamento' }, { valor: 'futuro', texto: 'Ainda não começou' }, { valor: 'encerrado', texto: 'Encerrado' }];

const CAMPOS = {
	midia: () => ({
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'm.descricao' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'm.id' },
		ativo: { rotulo: 'Ativa', grupo: 'Identificação', tipo: 'sn', sql: ativo('m') },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Identificação', tipo: 'data', sql: data('m.data_cadastro') },
		integracao_antiga: {
			rotulo: 'Veio da integração antiga', grupo: 'Identificação', tipo: 'sn', sql: integracaoAntiga('m'),
			ajuda: 'Mídias criadas pela integração antiga do MaestriaTech: ficam só para consulta (podem ser inativadas).',
		},
		eventos: { rotulo: 'Eventos da mídia', grupo: 'Uso', tipo: 'numero', sql: EVENTOS_DA('id_midia', 'm') },
		eventos_ativos: { rotulo: 'Eventos ativos da mídia', grupo: 'Uso', tipo: 'numero', sql: EVENTOS_ATIVOS_DA('id_midia', 'm') },
		clientes: { rotulo: 'Clientes com a mídia', grupo: 'Uso', tipo: 'numero', sql: CLIENTES('MIDIA_CRM_ID', 'm') },
	}),
	campanha: () => ({
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'c.descricao' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'c.id' },
		ativo: { rotulo: 'Ativa', grupo: 'Identificação', tipo: 'sn', sql: ativo('c') },
		observacao: { rotulo: 'Observação', grupo: 'Identificação', tipo: 'texto', sql: 'c.observacao' },
		data_inicial: { rotulo: 'Início', grupo: 'Período', tipo: 'data', sql: data('c.data_inicial') },
		data_final: { rotulo: 'Término', grupo: 'Período', tipo: 'data', sql: data('c.data_final') },
		vigencia: { rotulo: 'Vigência', grupo: 'Período', tipo: 'lista', valorTexto: true, sql: VIGENCIA('c') },
		eventos: { rotulo: 'Eventos da campanha', grupo: 'Uso', tipo: 'numero', sql: EVENTOS_DA('id_campanha', 'c') },
		clientes: { rotulo: 'Clientes com a campanha', grupo: 'Uso', tipo: 'numero', sql: CLIENTES('CAMPANHA_CRM_ID', 'c') },
		orcamentos: { rotulo: 'Orçamentos e pedidos com a campanha', grupo: 'Uso', tipo: 'numero', sql: ORCAMENTOS('CAMPANHA', 'c') },
	}),
	evento: () => ({
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'e.descricao' },
		descricao_reduzida: { rotulo: 'Descrição reduzida', grupo: 'Identificação', tipo: 'texto', sql: 'e.descricao_reduzida' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'e.id' },
		ativo: { rotulo: 'Ativo', grupo: 'Identificação', tipo: 'sn', sql: ativo('e') },
		midia: { rotulo: 'Mídia', grupo: 'Origem', tipo: 'lista', sql: 'e.id_midia' },
		campanha: { rotulo: 'Campanha', grupo: 'Origem', tipo: 'lista', sql: 'e.id_campanha', semValor: '(COALESCE(e.id_campanha, 0) = 0)' },
		data_inicial: { rotulo: 'Início', grupo: 'Período', tipo: 'data', sql: data('e.data_inicial') },
		data_final: { rotulo: 'Fim', grupo: 'Período', tipo: 'data', sql: data('e.data_final') },
		vigencia: { rotulo: 'Vigência', grupo: 'Período', tipo: 'lista', valorTexto: true, sql: VIGENCIA('e') },
		leads: { rotulo: 'Leads do evento', grupo: 'Uso', tipo: 'numero', sql: LEADS() },
		oportunidades: { rotulo: 'Oportunidades do evento', grupo: 'Uso', tipo: 'numero', sql: OPORTUNIDADES() },
		clientes: { rotulo: 'Clientes com o evento', grupo: 'Uso', tipo: 'numero', sql: CLIENTES('EVENTO_CRM_ID', 'e') },
		orcamentos: { rotulo: 'Orçamentos e pedidos com o evento', grupo: 'Uso', tipo: 'numero', sql: ORCAMENTOS('EVENTO', 'e') },
		rdstation: { rotulo: 'Tag RD Station', grupo: 'Integração', tipo: 'texto', sql: 'e.RDSTATION_ID', rdstation: true },
		integracao_antiga: {
			rotulo: 'Veio da integração antiga', grupo: 'Integração', tipo: 'sn', sql: integracaoAntiga('e'),
			ajuda: 'Eventos criados pela integração antiga do MaestriaTech: ficam só para consulta (podem ser inativados).',
		},
	}),
};

/*
 * Colunas da grid. Tipos próprios das telas (desenhados no front): codigo, titulo (descrição em destaque), ativo
 * (selo), periodo (início – fim, com a vigência), contagem ("Nenhum" quando zero) e origem (selo da integração antiga).
 */
const COLUNAS = {
	midia: () => ({
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Mídia', grupo: 'Identificação', tipo: 'titulo', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		eventos: { rotulo: 'Eventos', grupo: 'Uso', tipo: 'contagem', padrao: true, sql: EVENTOS_DA('id_midia', 'm') },
		eventos_ativos: { rotulo: 'Eventos ativos', grupo: 'Uso', tipo: 'contagem', sql: EVENTOS_ATIVOS_DA('id_midia', 'm') },
		clientes: { rotulo: 'Clientes', grupo: 'Uso', tipo: 'contagem', sql: CLIENTES('MIDIA_CRM_ID', 'm') },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Identificação', tipo: 'data', padrao: true, dado: 'data_cadastro', ordem: 'data_cadastro' },
		origem: { rotulo: 'Integração antiga', grupo: 'Identificação', tipo: 'origem', dado: 'saxweb_id', ordem: false },
		situacao: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'ativo', padrao: true, dado: 'ativo', ordem: 'ativo' },
	}),
	campanha: () => ({
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Campanha', grupo: 'Identificação', tipo: 'titulo', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		periodo: { rotulo: 'Período', grupo: 'Período', tipo: 'periodo', padrao: true, dado: 'data_inicial', ordem: 'data_inicial' },
		data_inicial: { rotulo: 'Início', grupo: 'Período', tipo: 'data', dado: 'data_inicial', ordem: 'data_inicial' },
		data_final: { rotulo: 'Término', grupo: 'Período', tipo: 'data', dado: 'data_final', ordem: 'data_final' },
		eventos: { rotulo: 'Eventos', grupo: 'Uso', tipo: 'contagem', padrao: true, sql: EVENTOS_DA('id_campanha', 'c') },
		clientes: { rotulo: 'Clientes', grupo: 'Uso', tipo: 'contagem', sql: CLIENTES('CAMPANHA_CRM_ID', 'c') },
		orcamentos: { rotulo: 'Orçamentos/pedidos', grupo: 'Uso', tipo: 'contagem', sql: ORCAMENTOS('CAMPANHA', 'c') },
		situacao: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'ativo', padrao: true, dado: 'ativo', ordem: 'ativo' },
	}),
	evento: () => ({
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Evento', grupo: 'Identificação', tipo: 'titulo', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		descricao_reduzida: { rotulo: 'Descrição reduzida', grupo: 'Identificação', tipo: 'texto', dado: 'descricao_reduzida', ordem: 'descricao_reduzida' },
		midia: { rotulo: 'Mídia', grupo: 'Origem', tipo: 'texto', padrao: true, dado: 'midia_descricao', ordem: 'midia' },
		campanha: { rotulo: 'Campanha', grupo: 'Origem', tipo: 'texto', padrao: true, dado: 'campanha_descricao', ordem: 'campanha' },
		periodo: { rotulo: 'Período', grupo: 'Período', tipo: 'periodo', padrao: true, dado: 'data_inicial', ordem: 'data_inicial' },
		data_inicial: { rotulo: 'Início', grupo: 'Período', tipo: 'data', dado: 'data_inicial', ordem: 'data_inicial' },
		data_final: { rotulo: 'Fim', grupo: 'Período', tipo: 'data', dado: 'data_final', ordem: 'data_final' },
		leads: { rotulo: 'Leads', grupo: 'Uso', tipo: 'contagem', padrao: true, sql: LEADS() },
		oportunidades: { rotulo: 'Oportunidades', grupo: 'Uso', tipo: 'contagem', sql: OPORTUNIDADES() },
		clientes: { rotulo: 'Clientes', grupo: 'Uso', tipo: 'contagem', sql: CLIENTES('EVENTO_CRM_ID', 'e') },
		orcamentos: { rotulo: 'Orçamentos/pedidos', grupo: 'Uso', tipo: 'contagem', sql: ORCAMENTOS('EVENTO', 'e') },
		rdstation: { rotulo: 'Tag RD Station', grupo: 'Integração', tipo: 'texto', dado: 'rdstation_id', ordem: false, rdstation: true },
		origem: { rotulo: 'Integração antiga', grupo: 'Integração', tipo: 'origem', dado: 'saxweb_id', ordem: false },
		situacao: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'ativo', padrao: true, dado: 'ativo', ordem: 'ativo' },
	}),
};

const ATALHOS = {
	midia: [
		{ nome: 'Sem eventos', definicao: { op: 'E', itens: [{ campo: 'eventos', operador: 'igual', valor: 0 }] } },
		{ nome: 'Sem eventos ativos', definicao: { op: 'E', itens: [{ campo: 'eventos_ativos', operador: 'igual', valor: 0 }] } },
	],
	campanha: [
		{ nome: 'Em andamento', definicao: { op: 'E', itens: [{ campo: 'vigencia', operador: 'em', valor: ['vigente'], rotulos: { vigente: 'Em andamento' } }] } },
		{ nome: 'Encerradas e ainda ativas', definicao: { op: 'E', itens: [{ campo: 'vigencia', operador: 'em', valor: ['encerrado'], rotulos: { encerrado: 'Encerrado' } }, { campo: 'ativo', operador: 'sim' }] } },
		{ nome: 'Sem eventos', definicao: { op: 'E', itens: [{ campo: 'eventos', operador: 'igual', valor: 0 }] } },
	],
	evento: [
		{ nome: 'Em andamento', definicao: { op: 'E', itens: [{ campo: 'vigencia', operador: 'em', valor: ['vigente'], rotulos: { vigente: 'Em andamento' } }] } },
		{ nome: 'Encerrados e ainda ativos', definicao: { op: 'E', itens: [{ campo: 'vigencia', operador: 'em', valor: ['encerrado'], rotulos: { encerrado: 'Encerrado' } }, { campo: 'ativo', operador: 'sim' }] } },
		{ nome: 'Sem campanha', definicao: { op: 'E', itens: [{ campo: 'campanha', operador: 'vazio' }] } },
		{ nome: 'Sem leads', definicao: { op: 'E', itens: [{ campo: 'leads', operador: 'igual', valor: 0 }] } },
	],
};

const consultar = (sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT });

// Colunas de crm_eventos da base (RDSTATION_ID não existe nas bases mais antigas), guardadas por empresa
const colunasEvento = bancoEmpresa.porEmpresa(() => consultar(
	`SELECT COLUMN_NAME nome FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'crm_eventos'`,
	{ banco: `${bancoEmpresa.prefixo()}_principal` },
).then((linhas) => new Set(linhas.map((l) => String(l.nome).toUpperCase()))));

async function temColunaRdStation() {
	try {
		return (await colunasEvento()).has('RDSTATION_ID');
	} catch (e) {
		return false;
	}
}

/** RD Station ativa em alguma empresa liberada ao usuário (e a coluna da tag existe na base). */
async function rdStationAtiva(req) {
	if (!await temColunaRdStation()) return false;
	try {
		const permitidas = await filiais.permitidas(req);
		if (permitidas && !permitidas.length) return false;
		const [linha] = await consultar(`SELECT COUNT(*) qtd FROM ${PRI}.integracao_rdstation WHERE INTEGRACAO_ATIVA = 'S'${permitidas ? ` AND EMPRESA_ID IN (${permitidas.map(Number).join(',')})` : ''}`);
		return Number(linha && linha.qtd) > 0;
	} catch (e) {
		return false; // base sem a tabela da integração
	}
}

/** Quem consulta a tela vê todos os campos; os do RD Station só com a integração ativa. */
async function permitido(req) {
	const rd = await rdStationAtiva(req);
	return (chave, c) => !c.rdstation || rd;
}

/** GET /crm_<cadastro>/filtros — campos, operadores e filtros prontos. */
function catalogo(tipo) {
	return async (req, res) => {
		try {
			const opcoes = { vigencia: VIGENCIAS };
			if (tipo === 'evento') {
				const lista = (sql) => consultar(sql).catch(() => []);
				[opcoes.midia, opcoes.campanha] = await Promise.all([
					lista(`SELECT id valor, IF(COALESCE(ativo, 1) = 0, CONCAT(TRIM(descricao), ' (inativa)'), TRIM(descricao)) texto FROM ${PRI}.crm_midias WHERE TRIM(descricao) <> '' ORDER BY COALESCE(ativo, 1) = 0, descricao`),
					lista(`SELECT id valor, IF(COALESCE(ativo, 1) = 0, CONCAT(TRIM(descricao), ' (inativa)'), TRIM(descricao)) texto FROM ${PRI}.crm_campanhas WHERE TRIM(descricao) <> '' ORDER BY COALESCE(ativo, 1) = 0, descricao`),
				]);
			}
			const campos = catalogoPublico(CAMPOS[tipo](), await permitido(req))
				.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
				.filter((c) => c.tipo !== 'lista' || (c.opcoes && c.opcoes.length));
			res.json({ campos, atalhos: ATALHOS[tipo] });
		} catch (erro) {
			console.error('Erro ao montar o catálogo de filtros do CRM:', erro);
			res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
		}
	};
}

const porTipo = (tipo) => ({ campos: CAMPOS[tipo], colunas: COLUNAS[tipo], permitido, catalogo: catalogo(tipo), ATALHOS: ATALHOS[tipo] });

module.exports = {
	midia: porTipo('midia'), campanha: porTipo('campanha'), evento: porTipo('evento'),
	rdStationAtiva, temColunaRdStation, VIGENCIA, data,
};
