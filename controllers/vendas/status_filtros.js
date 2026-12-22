const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

const PRINCIPAL = bancoEmpresa.banco('principal');

/*
 * Filtro avançado e colunas da grid da listagem de Vendas > Cadastros > Status (controllers/vendas/status.js).
 * A listagem usa o Sequelize sobre cad_status (banco público, apelido "cad_status"); orçamentos/pedidos e compras
 * ficam no banco principal. Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const T = 'cad_status';
// Campos "True"/"False" (texto) viram S/N para o filtro e para a grid
const verdadeiro = (coluna) => `IF(${T}.${coluna} = 'True', 'S', 'N')`;
const simNao = (coluna) => `COALESCE(${T}.${coluna}, 'N')`;
// O desktop grava "0000-00-00" como data vazia
const data = (coluna) => `NULLIF(${T}.${coluna}, '0000-00-00')`;

// Uso do status: orçamentos/pedidos/O.S. (cad_orca) e compras (cad_comp), os dois com índice em STATUS
const ORCAMENTOS = () => `(SELECT COUNT(*) FROM ${PRINCIPAL}.cad_orca o WHERE o.STATUS = ${T}.CODIGO)`;
const COMPRAS = () => `(SELECT COUNT(*) FROM ${PRINCIPAL}.cad_comp c WHERE c.status = ${T}.CODIGO)`;
// Integração Mercos: código do status na Mercos (por empresa) e empresas que integram o status
const CODIGO_MERCOS = `IF(EXISTS(SELECT 1 FROM status_mercos_ids m WHERE m.STATUS_ID = ${T}.CODIGO AND TRIM(m.MERCOS_ID) <> ''), 'S', 'N')`;
const INTEGRA_MERCOS = `IF(EXISTS(SELECT 1 FROM status_mercos_filial f WHERE f.STATUS_ID = ${T}.CODIGO AND f.INTEGRAR_MERCOS = 'S'), 'S', 'N')`;

/** Campos do filtro avançado (todos os campos do cadastro, inclusive os que não aparecem na grid). */
function campos() {
	return {
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: `${T}.DESCRICAO` },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: `${T}.CODIGO` },
		ativo: { rotulo: 'Ativo', grupo: 'Identificação', tipo: 'sn', sql: verdadeiro('SITUACAO') },
		ordem: {
			rotulo: 'Ordem', grupo: 'Identificação', tipo: 'numero', sql: `${T}.ORDEM`,
			// Ordem 0 é válida: "sem ordem" é só o campo em branco
			especiais: { sem_ordem: { rotulo: 'sem ordem', sql: `${T}.ORDEM IS NULL` }, com_ordem: { rotulo: 'com ordem', sql: `${T}.ORDEM IS NOT NULL` } },
		},
		exibir_em_orcamentos: { rotulo: 'Usado em orçamentos', grupo: 'Onde aparece', tipo: 'sn', sql: simNao('EXIBIR_EM_ORCAMENTOS') },
		exibir_em_pedidos: { rotulo: 'Usado em pedidos', grupo: 'Onde aparece', tipo: 'sn', sql: simNao('EXIBIR_EM_PEDIDOS') },
		aprovar_ordem_servico: { rotulo: 'Aprova ordem de serviço', grupo: 'Onde aparece', tipo: 'sn', sql: simNao('APROVAR_ORDEM_SERVICO') },
		site: { rotulo: 'Site', grupo: 'Onde aparece', tipo: 'sn', sql: simNao('SITE') },
		visivel_cliente_online: { rotulo: 'Visível ao cliente online', grupo: 'Onde aparece', tipo: 'sn', sql: simNao('VISIVEL_CLIENTE_ONLINE') },
		status_projeto: { rotulo: 'Projetos', grupo: 'Outros módulos', tipo: 'sn', sql: verdadeiro('STATUS_PROJETO') },
		mostrar_financeiro: { rotulo: 'Financeiro', grupo: 'Outros módulos', tipo: 'sn', sql: verdadeiro('MOSTRAR_FINANCEIRO') },
		mostrar_fase: { rotulo: 'CRM: fase', grupo: 'Outros módulos', tipo: 'sn', sql: verdadeiro('MOSTRAR_FASE') },
		mostrar_lead: { rotulo: 'CRM: situação do lead', grupo: 'Outros módulos', tipo: 'sn', sql: verdadeiro('mostrar_lead') },
		encerra_estrategia: { rotulo: 'CRM: encerra a estratégia', grupo: 'Outros módulos', tipo: 'sn', sql: verdadeiro('ENCERRA_ESTRATEGIA') },
		mostrar_historico_obs: { rotulo: 'CRM: tipo de nota', grupo: 'Outros módulos', tipo: 'sn', sql: verdadeiro('MOSTRAR_HISTORICO_OBS') },
		mostrar_contrato: { rotulo: 'Pedagógico: movimentações de contratos', grupo: 'Pedagógico', tipo: 'sn', sql: verdadeiro('MOSTRAR_CONTRATO') },
		mostrar_turma: { rotulo: 'Pedagógico: status de turma', grupo: 'Pedagógico', tipo: 'sn', sql: verdadeiro('MOSTRAR_TURMA') },
		nao_exibir_turma_consulta: { rotulo: 'Pedagógico: oculta a turma na consulta', grupo: 'Pedagógico', tipo: 'sn', sql: verdadeiro('NAO_EXIBIR_TURMA_CONSULTA') },
		contar_aluno_turma: { rotulo: 'Pedagógico: conta aluno na turma', grupo: 'Pedagógico', tipo: 'sn', sql: verdadeiro('CONTAR_ALUNO_TURMA') },
		mostrar_pauta: { rotulo: 'Pedagógico: pautas de chamada', grupo: 'Pedagógico', tipo: 'sn', sql: verdadeiro('MOSTRAR_PAUTA') },
		frequencia_aluno_turma: { rotulo: 'Pedagógico: aluno frequente (evasão)', grupo: 'Pedagógico', tipo: 'sn', sql: verdadeiro('FREQUENCIA_ALUNO_TURMA') },
		mostrar_avaliacao: { rotulo: 'Pedagógico: tipo de avaliação', grupo: 'Pedagógico', tipo: 'sn', sql: verdadeiro('MOSTRAR_AVALIACAO') },
		mostrar_curso: { rotulo: 'Pedagógico: categoria de curso', grupo: 'Pedagógico', tipo: 'sn', sql: verdadeiro('MOSTRAR_CURSO') },
		mostrar_extra_classe: { rotulo: 'Pedagógico: atividade extra classe', grupo: 'Pedagógico', tipo: 'sn', sql: verdadeiro('MOSTRAR_EXTRA_CLASSE') },
		motivo_pausa: {
			rotulo: 'PPCP: motivo de pausa', grupo: 'Outros módulos', tipo: 'sn', sql: verdadeiro('MOSTRAR_MOTIVO_PAUSA'),
			ajuda: 'Status oferecido como motivo ao pausar um apontamento de produção (marcado no MaestriaTech desktop).',
		},
		orcamentos: {
			rotulo: 'Orçamentos, pedidos e O.S. com o status', grupo: 'Uso', tipo: 'numero', sql: ORCAMENTOS(),
			ajuda: 'Quantidade de orçamentos, pedidos e ordens de serviço que estão com este status.',
		},
		compras: { rotulo: 'Compras com o status', grupo: 'Uso', tipo: 'numero', sql: COMPRAS() },
		codigo_mercos: {
			rotulo: 'Tem código na Mercos', grupo: 'Integração Mercos', tipo: 'sn', sql: CODIGO_MERCOS,
			ajuda: 'O status tem o código correspondente na Mercos em ao menos uma empresa.',
		},
		integra_mercos: {
			rotulo: 'Integra com a Mercos', grupo: 'Integração Mercos', tipo: 'sn', sql: INTEGRA_MERCOS,
			ajuda: 'Ao menos uma empresa está marcada para integrar este status com a Mercos.',
		},
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: data('DATA_CADASTRO') },
		data_alteracao: { rotulo: 'Data de alteração', grupo: 'Datas', tipo: 'data', sql: data('DATA_ALTERACAO') },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): codigo, status (selo com a cor), cor (#RRGGBB),
 * usos (onde o status aparece), ativo (True/False) e contagem ("Nenhum" quando zero).
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Status', grupo: 'Identificação', tipo: 'status', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		usos: { rotulo: 'Usado em', grupo: 'Onde aparece', tipo: 'usos', padrao: true, dado: 'usos', ordem: false },
		ordem: { rotulo: 'Ordem', grupo: 'Identificação', tipo: 'numero', padrao: true, dado: 'ordem', ordem: 'ordem' },
		situacao: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'ativo', padrao: true, dado: 'situacao', ordem: 'situacao' },
		cor: { rotulo: 'Cor', grupo: 'Identificação', tipo: 'cor', dado: 'cor', ordem: 'cor' },
		exibir_em_orcamentos: { rotulo: 'Orçamentos', grupo: 'Onde aparece', tipo: 'sn', dado: 'exibir_em_orcamentos', ordem: 'exibir_em_orcamentos' },
		exibir_em_pedidos: { rotulo: 'Pedidos', grupo: 'Onde aparece', tipo: 'sn', dado: 'exibir_em_pedidos', ordem: 'exibir_em_pedidos' },
		aprovar_ordem_servico: { rotulo: 'Aprova O.S.', grupo: 'Onde aparece', tipo: 'sn', dado: 'aprovar_ordem_servico', ordem: 'aprovar_ordem_servico' },
		site: { rotulo: 'Site', grupo: 'Onde aparece', tipo: 'sn', dado: 'site', ordem: 'site' },
		visivel_cliente_online: { rotulo: 'Cliente online', grupo: 'Onde aparece', tipo: 'sn', dado: 'visivel_cliente_online', ordem: 'visivel_cliente_online' },
		status_projeto: { rotulo: 'Projetos', grupo: 'Outros módulos', tipo: 'sn', sql: verdadeiro('STATUS_PROJETO') },
		mostrar_financeiro: { rotulo: 'Financeiro', grupo: 'Outros módulos', tipo: 'sn', sql: verdadeiro('MOSTRAR_FINANCEIRO') },
		mostrar_fase: { rotulo: 'CRM: fase', grupo: 'Outros módulos', tipo: 'sn', sql: verdadeiro('MOSTRAR_FASE') },
		mostrar_lead: { rotulo: 'CRM: lead', grupo: 'Outros módulos', tipo: 'sn', sql: verdadeiro('mostrar_lead') },
		encerra_estrategia: { rotulo: 'CRM: encerra estratégia', grupo: 'Outros módulos', tipo: 'sn', sql: verdadeiro('ENCERRA_ESTRATEGIA') },
		mostrar_historico_obs: { rotulo: 'CRM: tipo de nota', grupo: 'Outros módulos', tipo: 'sn', sql: verdadeiro('MOSTRAR_HISTORICO_OBS') },
		motivo_pausa: { rotulo: 'PPCP: motivo de pausa', grupo: 'Outros módulos', tipo: 'sn', sql: verdadeiro('MOSTRAR_MOTIVO_PAUSA') },
		mostrar_contrato: { rotulo: 'Ped.: contratos', grupo: 'Pedagógico', tipo: 'sn', sql: verdadeiro('MOSTRAR_CONTRATO') },
		mostrar_turma: { rotulo: 'Ped.: status de turma', grupo: 'Pedagógico', tipo: 'sn', sql: verdadeiro('MOSTRAR_TURMA') },
		nao_exibir_turma_consulta: { rotulo: 'Ped.: oculta turma', grupo: 'Pedagógico', tipo: 'sn', sql: verdadeiro('NAO_EXIBIR_TURMA_CONSULTA') },
		contar_aluno_turma: { rotulo: 'Ped.: conta aluno', grupo: 'Pedagógico', tipo: 'sn', sql: verdadeiro('CONTAR_ALUNO_TURMA') },
		mostrar_pauta: { rotulo: 'Ped.: pautas', grupo: 'Pedagógico', tipo: 'sn', sql: verdadeiro('MOSTRAR_PAUTA') },
		frequencia_aluno_turma: { rotulo: 'Ped.: aluno frequente', grupo: 'Pedagógico', tipo: 'sn', sql: verdadeiro('FREQUENCIA_ALUNO_TURMA') },
		mostrar_avaliacao: { rotulo: 'Ped.: tipo de avaliação', grupo: 'Pedagógico', tipo: 'sn', sql: verdadeiro('MOSTRAR_AVALIACAO') },
		mostrar_curso: { rotulo: 'Ped.: categoria de curso', grupo: 'Pedagógico', tipo: 'sn', sql: verdadeiro('MOSTRAR_CURSO') },
		mostrar_extra_classe: { rotulo: 'Ped.: extra classe', grupo: 'Pedagógico', tipo: 'sn', sql: verdadeiro('MOSTRAR_EXTRA_CLASSE') },
		orcamentos: { rotulo: 'Orçamentos/pedidos', grupo: 'Uso', tipo: 'contagem', sql: ORCAMENTOS() },
		compras: { rotulo: 'Compras', grupo: 'Uso', tipo: 'contagem', sql: COMPRAS() },
		codigo_mercos: { rotulo: 'Código na Mercos', grupo: 'Integração Mercos', tipo: 'sn', sql: CODIGO_MERCOS },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		data_alteracao: { rotulo: 'Alteração', grupo: 'Datas', tipo: 'data', dado: 'data_alteracao', ordem: 'data_alteracao' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Usados em pedidos', definicao: { op: 'E', itens: [{ campo: 'exibir_em_pedidos', operador: 'sim' }] } },
	{ nome: 'Sem uso em orçamentos, pedidos e compras', definicao: { op: 'E', itens: [{ campo: 'orcamentos', operador: 'igual', valor: 0 }, { campo: 'compras', operador: 'igual', valor: 0 }] } },
	{ nome: 'Sem ordem definida', definicao: { op: 'E', itens: [{ campo: 'ordem', operador: 'sem_ordem' }] } },
	{ nome: 'Sem código na Mercos', definicao: { op: 'E', itens: [{ campo: 'codigo_mercos', operador: 'nao' }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /status/filtros — campos, operadores e filtros prontos. */
async function catalogo(req, res) {
	try {
		res.json({ campos: catalogoPublico(campos(), await permitido(req)), atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de status:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, ATALHOS };
