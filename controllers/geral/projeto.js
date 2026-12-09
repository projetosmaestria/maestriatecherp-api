const Op = require('sequelize').Op;
const Sequelize = require('sequelize');
const { QueryTypes } = require('sequelize');
const Projeto = require('../../models/geral/projeto');
const db = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { emUso, referenciaBloqueada } = require('../../utils/usos');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const parametros = require('../../utils/parametros_cliente');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const { rtfParaTexto, ehRtf } = require('../../utils/rtf_texto');
const filtrosProjeto = require('./projeto_filtros');
const resumoProjeto = require('./projeto_resumo');
const projuris = require('../../utils/projuris_campo');

/*
 * Financeiro > Cadastros > Projetos — publico.projeto, o mesmo cadastro do desktop (PROJETO/forms_cadastro/
 * u_cadastroprojeto.pas). Decisões em docs/projetos/decisoes.md.
 *
 * Campos da tela: descrição, status (obrigatório: só os status marcados como "Projetos"), situação, cliente, responsável
 * (obrigatório com OBRIGATORIO_RESPONSAVEL_PROJETO), centro de custo, fornecedor, prazos, implantação (VT, survey,
 * projeto), planejamento (esforço, custo e receita estimado × real), justificativa, premissas e restrições (texto
 * simples: o RTF do desktop é lido como texto e só é regravado quando o texto muda), outras informações (quantidade de
 * clientes e faturamento estimados, grupo de clientes, grupo de produtos, data de aprovação; simulador só leitura),
 * identificador (mantido), observação e as listas interessados (projeto_interessado), clientes vinculados
 * (projeto_cliente) e cidades (projeto_cidades), gravadas junto com o projeto numa transação.
 *
 * Na alteração, o campo (ou lista) que não vem no corpo fica como está (telas antigas, outras chamadas). As listas não
 * repetem: o que já está gravado repetido (o desktop não conferia) fica como está e aparece uma vez; o que sai da lista
 * sai com as repetições. Interessado/cliente/cidade que não existe mais na origem continua gravado e aparece marcado.
 *
 * Gravação como no desktop: DATA_CADASTRO = hoje na inclusão; "sem vínculo" = 0 no cliente, centro de custo, grupos e
 * NULL no responsável, status e fornecedor. Textos (blob) em Windows-1252 com CRLF. OBS_GERAL fica como está.
 *
 * Modelos de projeto (MODELO = 'S', script_projetos_modelos.sql): ficam fora da listagem e das buscas (modelo=S lista
 * só os modelos); marcar ou desmarcar exige 1023.06. A cópia (salvar como modelo e novo a partir do modelo) fica em
 * ./projeto_modelo.js.
 */

// Cadastros > Colaboradores > Configurar Permissões > Financeiro > Cadastros > 1023 - Projetos (obras)
const PERMISSAO_CONSULTAR = '1023.01';
const PERMISSAO_NOVO = '1023.02';
const PERMISSAO_ALTERAR = '1023.03';
const PERMISSAO_EXCLUIR = '1023.04';
const PERMISSAO_MODELOS = '1023.06';
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Cadastros &gt; 1023 - Projetos (obras)';

const FINANCEIRO = bancoEmpresa.banco('financeiro');
const PRINCIPAL = bancoEmpresa.banco('principal');
const PUBLICO = bancoEmpresa.banco('publico');

const ORDENACOES = {
	id_projeto: 'id_projeto', codigo: 'id_projeto', descricao: 'descricao', ativo: 'ativo', data_cadastro: 'data_cadastro',
	data_inicio_estimado: 'data_inicio_estimado', data_fim_estimado: 'data_fim_estimado', data_inicio_real: 'data_inicio_real',
	data_fim_real: 'data_fim_real', rece_estimado: 'rece_estimado',
	nome_cliente: Sequelize.literal('nome_cliente'), nome_responsavel: Sequelize.literal('nome_responsavel'),
	nome_centro_custo: Sequelize.literal('nome_centro_custo'), qtd_lancamentos: Sequelize.literal('qtd_lancamentos'),
	nome_status: Sequelize.literal('nome_status'),
};

// Nomes dos vínculos e lançamentos do projeto (contas a pagar e a receber das empresas liberadas para o usuário;
// filial: condição de filiais_usuario sobre o apelido "x")
const QTD_LANCAMENTOS = (filial = '') => `((SELECT COUNT(*) FROM ${FINANCEIRO}.ct_pagar x WHERE x.ID_PROJETO = projeto.ID_PROJETO${filial}) + (SELECT COUNT(*) FROM ${FINANCEIRO}.ct_receb x WHERE x.ID_PROJETO = projeto.ID_PROJETO${filial}))`;
// Cartão da busca de projetos (Painel do projeto): papel do usuário, atraso e cor do status
const CARTAO_BUSCA = (usuario) => {
	const atrasado = `(projeto.DATA_FIM_ESTIMADO > '1900-01-01' AND projeto.DATA_FIM_ESTIMADO < CURDATE() AND NOT (projeto.DATA_FIM_REAL IS NOT NULL AND projeto.DATA_FIM_REAL > '1900-01-01'))`;
	return [
		[Sequelize.literal(require('./projeto_carteira')._interno.PAPEL(Number(usuario) || 0)), 'papel'],
		[Sequelize.literal(`IF(${atrasado}, 'S', 'N')`), 'atrasado'],
		[Sequelize.literal(`IF(${atrasado}, DATEDIFF(CURDATE(), projeto.DATA_FIM_ESTIMADO), 0)`), 'dias_atraso'],
		[Sequelize.literal(`(SELECT st.COR FROM ${PUBLICO}.cad_status st WHERE st.CODIGO = projeto.LIG_ID_STATUS AND projeto.LIG_ID_STATUS > 0)`), 'cor_status'],
	];
};
const EXTRAS = (filial = '') => [
	[Sequelize.literal(filtrosProjeto.NOME.cliente()), 'nome_cliente'],
	[Sequelize.literal(filtrosProjeto.NOME.responsavel()), 'nome_responsavel'],
	[Sequelize.literal(filtrosProjeto.NOME.centro()), 'nome_centro_custo'],
	[Sequelize.literal(filtrosProjeto.NOME.status()), 'nome_status'],
	[Sequelize.literal(QTD_LANCAMENTOS(filial)), 'qtd_lancamentos'],
];

// Onde o projeto é usado (sem chave estrangeira: o desktop grava 0/NULL para "sem projeto"). Bloqueia a exclusão (409).
// Interessados, cidades e clientes vinculados são partes do projeto: saem junto na exclusão (não bloqueiam).
const USOS = () => [
	{ nome: 'conta(s) a pagar', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.ct_pagar WHERE ID_PROJETO = :codigo` },
	{ nome: 'conta(s) a receber', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.ct_receb WHERE ID_PROJETO = :codigo` },
	{ nome: 'lançamento(s) de conta', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.mv_conta WHERE ID_PROJETO = :codigo` },
	{ nome: 'rateio(s) de título', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.ct_rateio WHERE PROJETO_ID = :codigo` },
	{ nome: 'comissão(ões)', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.contas_comis WHERE PROJETO_ID = :codigo` },
	{ nome: 'regra(s) de alçada', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.alcada_regra WHERE PROJETO_ID = :codigo` },
	{ nome: 'aprovador(es) de alçada', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.alcada_aprovador WHERE PROJETO_ID = :codigo` },
	{ nome: 'aprovação(ões) de título', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.aprovacao_titulo WHERE PROJETO_ID = :codigo` },
	{ nome: 'orçamento(s)/pedido(s)', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.cad_orca WHERE :codigo IN (ID_PROJETO, PROJETO_SERVICO_ID)` },
	{ nome: 'compra(s)', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.cad_comp WHERE PROJETO_ID = :codigo` },
	{ nome: 'transação(ões)', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.transacoes WHERE PROJETO_ID = :codigo` },
	{ nome: 'cenário(s)', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.cenarios WHERE ID_PROJETO = :codigo` },
	{ nome: 'repasse(s) financeiro(s)', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.repasse_financeiro_projetos WHERE PROJETO_ID = :codigo` },
	{ nome: 'apuração(ões) de direitos autorais', sql: `SELECT (SELECT COUNT(*) FROM ${PRINCIPAL}.direitosautorais_apurados WHERE PROJETO_ID = :codigo) + (SELECT COUNT(*) FROM ${PRINCIPAL}.direitosautorais_comissao WHERE PROJETO_ID = :codigo) qtd` },
	{ nome: 'item(ns) de importação de serviços', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.importacao_planilha_servicos_itens WHERE PROJETO_ID = :codigo` },
	{ nome: 'integração(ões) de correio', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.integracao_cliente_correio_api WHERE PROJETO_ID = :codigo` },
	{ nome: 'atividade(s) do projeto', sql: `SELECT COUNT(*) qtd FROM ${PUBLICO}.projeto_atividades WHERE LIG_ID_PROJETO = :codigo` },
	{ nome: 'item(ns) de resumo do projeto', sql: `SELECT COUNT(*) qtd FROM ${PUBLICO}.projeto_resumo_itens WHERE LIG_ID_PROJETO = :codigo` },
	{ nome: 'fornecedor(es)', sql: `SELECT COUNT(*) qtd FROM ${PUBLICO}.cad_forn WHERE :codigo IN (PROJETO_ID, PROJETO_SPLIT_ID)` },
	{ nome: 'produto(s)', sql: `SELECT COUNT(*) qtd FROM ${PUBLICO}.cad_prod WHERE ID_PROJETO = :codigo OR projeto = :codigo` },
	{ nome: 'grade(s)', sql: `SELECT COUNT(*) qtd FROM ${PUBLICO}.grades WHERE ID_PROJETO = :codigo` },
	{ nome: 'colaborador(es) (comissão)', sql: `SELECT COUNT(*) qtd FROM ${PUBLICO}.cad_vend WHERE COMISSAO_PROJETO_ID = :codigo` },
];

// Rótulos iguais aos da tela (log de auditoria)
const ROTULOS = {
	descricao: 'Descrição', status: 'Status', ativo: 'Situação', cliente: 'Cliente', centro_custo: 'Centro de custo', responsavel: 'Responsável',
	fornecedor: 'Fornecedor',
	data_inicio_estimado: 'Início estimado', data_fim_estimado: 'Fim estimado', data_inicio_real: 'Início real', data_fim_real: 'Fim real',
	data_visita_tecnica: 'Visita técnica (VT)', data_survey: 'Survey', data_projeto: 'Projeto concluído',
	esforco_estimado: 'Esforço estimado (horas)', esforco_real: 'Esforço real (horas)', custo_estimado: 'Custo estimado (R$)', custo_real: 'Custo real (R$)',
	receita_estimada: 'Receita estimada (%)', receita_real: 'Receita real (%)',
	justificativa: 'Justificativa', premissas: 'Premissas', restricoes: 'Restrições',
	qtde_clientes_estimado: 'Quantidade estimada de clientes', faturamento_estimado: 'Faturamento estimado (R$)',
	grupo_cliente: 'Grupo de clientes', grupo_produto: 'Grupo de produtos', data_aprovacao: 'Data de aprovação/assinatura',
	interessados: 'Interessados', clientes_vinculados: 'Clientes vinculados', cidades: 'Cidades',
	observacao: 'Observação', projuris_id: projuris.ROTULO,
	modelo: 'Modelo de projeto', modelo_origem: 'Criado a partir do modelo', copiado_de: 'Copiado do projeto',
};
const LOG = { tabela: 'projeto', entidade: 'Projeto', rotulos: ROTULOS };
const DATAS_IMPLANTACAO = ['data_visita_tecnica', 'data_survey', 'data_projeto'];
const DATAS = ['data_inicio_estimado', 'data_fim_estimado', 'data_inicio_real', 'data_fim_real'];

// Planejamento: campo da tela → coluna, limites (decimal(5,2) no esforço; float nos demais)
const PLANEJAMENTO = {
	esforco_estimado: { coluna: 'ESFOR_ESTIMADO', min: 0, max: 999.99 },
	esforco_real: { coluna: 'ESFOR_REAL', min: 0, max: 999.99 },
	custo_estimado: { coluna: 'CUST_ESTIMADO', min: 0, max: 999999999.99 },
	custo_real: { coluna: 'CUST_REAL', min: 0, max: 999999999.99 },
	receita_estimada: { coluna: 'RECE_ESTIMADO', min: -999999999.99, max: 999999999.99 },
	receita_real: { coluna: 'RECE_REAL', min: -999999999.99, max: 999999999.99 },
};
// Textos longos do desktop (blob RTF): campo da tela → coluna
const TEXTOS = { justificativa: 'JUSTIFICATIVA', premissas: 'PREMISSA', restricoes: 'RESTRICOES' };
const MAX_TEXTO = 60000;

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} projetos.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const consultar = (sql, replacements, transaction) => db.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => db.query(sql, { replacements, transaction });
const numero = (v) => (v === null || v === undefined || v === '' ? 0 : Number(v));
const temCampo = (body, campo) => Object.prototype.hasOwnProperty.call(body || {}, campo);
const dataValida = (v) => (v && /^\d{4}-\d{2}-\d{2}$/.test(String(v)) && String(v) > '1900-01-01' ? String(v).slice(0, 10) : null);
const dataSql = (coluna, apelido) => `IF(${coluna} > '1900-01-01', DATE_FORMAT(${coluna}, '%Y-%m-%d'), NULL) ${apelido}`;
const decimal = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

// Texto (blob) no mesmo código de página do desktop (Windows-1252)
const CP1252 = { 0x20AC: 0x80, 0x201A: 0x82, 0x0192: 0x83, 0x201E: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02C6: 0x88, 0x2030: 0x89, 0x0160: 0x8A, 0x2039: 0x8B, 0x0152: 0x8C, 0x017D: 0x8E, 0x2018: 0x91, 0x2019: 0x92, 0x201C: 0x93, 0x201D: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02DC: 0x98, 0x2122: 0x99, 0x0161: 0x9A, 0x203A: 0x9B, 0x0153: 0x9C, 0x017E: 0x9E, 0x0178: 0x9F };
const CP1252_INVERSO = Object.fromEntries(Object.entries(CP1252).map(([u, b]) => [b, Number(u)]));
function lerTexto(valor) {
	if (valor === null || valor === undefined) return '';
	const texto = Buffer.isBuffer(valor) ? Array.from(valor, (b) => String.fromCodePoint(CP1252_INVERSO[b] || b)).join('') : String(valor);
	// RTF do editor do desktop (TRxDBRichEdit): mostrado como texto simples
	return (ehRtf(texto) ? rtfParaTexto(texto) : texto).replace(/\r\n?/g, '\n');
}
function gravarTexto(texto) {
	if (!texto) return null;
	const bytes = [];
	for (const ch of texto.replace(/\r?\n/g, '\r\n')) {
		const c = ch.codePointAt(0);
		bytes.push(c <= 0xFF ? c : (CP1252[c] || 0x3F));
	}
	return Buffer.from(bytes);
}
const textoBlob = (valor) => (valor === null || valor === undefined ? '' : Buffer.isBuffer(valor) ? valor.toString('latin1') : String(valor));

/** Regras do cadastro (parâmetros do desktop). */
async function regras() {
	const s = await parametros.sistema();
	return {
		exigir_responsavel: String(s.OBRIGATORIO_RESPONSAVEL_PROJETO || '').toUpperCase() === 'S',
		// PROJETO_CIDADES_IGUAIS = N: a cidade só pode estar em um projeto (como no desktop, só o "N" restringe)
		cidade_em_um_projeto: String(s.PROJETO_CIDADES_IGUAIS || '').toUpperCase() === 'N',
		produtos_resumo: String(s.PRODUTOS_PARA_RESUMO_PROJETOS || '').toUpperCase() === 'S',
	};
}

const SQL_STATUS_PROJETO = () => `SELECT CODIGO codigo, TRIM(DESCRICAO) descricao, COR cor, IF(SITUACAO = 'False', 'N', 'S') ativo
	FROM ${PUBLICO}.cad_status WHERE UPPER(STATUS_PROJETO) = 'TRUE'`;
/** Status de projeto (cad_status com "Projetos" marcado), como o combo do desktop. */
const statusDeProjeto = () => consultar(`${SQL_STATUS_PROJETO()} ORDER BY SITUACAO = 'False', DESCRICAO`);

/*
 * Leitura do projeto com os nomes dos vínculos, os textos e as listas. SQL próprio (fora do model): DATA_APROVACAO e
 * DATA_CADASTRO podem ter '0000-00-00' e os blobs não vão para as outras telas que usam o model.
 */
async function carregar(codigo, filial = '', transaction) {
	const [p] = await consultar(`SELECT projeto.ID_PROJETO id_projeto, projeto.DESCRICAO descricao, projeto.LIG_ID_CLIENTE lig_id_cliente,
			${DATAS.map((c) => dataSql(`projeto.${c.toUpperCase()}`, c)).join(', ')},
			${dataSql('projeto.DATA_CADASTRO', 'data_cadastro')}, ${dataSql('projeto.DATA_APROVACAO', 'data_aprovacao')},
			IF(projeto.ATIVO = 'N', 'N', 'S') ativo, projeto.ID_CENTROCUSTO id_centrocusto, projeto.LIG_ID_RESPONSAVEL lig_id_responsavel,
			projeto.LIG_ID_STATUS lig_id_status, projeto.FORNECEDOR_ID fornecedor_id, projeto.IDENTIFICADOR identificador,
			projeto.ESFOR_ESTIMADO esforco_estimado, projeto.ESFOR_REAL esforco_real, projeto.CUST_ESTIMADO custo_estimado, projeto.CUST_REAL custo_real,
			projeto.RECE_ESTIMADO receita_estimada, projeto.RECE_REAL receita_real,
			projeto.QTDE_CLIENTE_ESTIMADO qtde_clientes_estimado, projeto.FATURAMENTO_ESTIMADO faturamento_estimado,
			projeto.LIG_ID_GRUPO_CLIENTE grupo_cliente_id, projeto.LIG_ID_GRUPO_PRODUTO grupo_produto_id, projeto.LIG_ID_SIMULADOR simulador_id,
			projeto.OBS_DESCRICAO obs_descricao, projeto.JUSTIFICATIVA justificativa, projeto.PREMISSA premissas, projeto.RESTRICOES restricoes,
			${filtrosProjeto.NOME.cliente()} nome_cliente, ${filtrosProjeto.NOME.responsavel()} nome_responsavel,
			${filtrosProjeto.NOME.centro()} nome_centro_custo, ${filtrosProjeto.NOME.status()} nome_status,
			${filtrosProjeto.NOME.fornecedor()} nome_fornecedor, ${filtrosProjeto.NOME.grupoCliente()} nome_grupo_cliente,
			${filtrosProjeto.NOME.grupoProduto()} nome_grupo_produto,
			(SELECT TRIM(s.DESCRICAO) FROM ${PUBLICO}.projeto_simulador s WHERE s.ID_SIMULADOR = projeto.LIG_ID_SIMULADOR AND projeto.LIG_ID_SIMULADOR > 0) nome_simulador,
			${QTD_LANCAMENTOS(filial)} qtd_lancamentos
		FROM ${PUBLICO}.projeto projeto WHERE projeto.ID_PROJETO = :codigo`, { codigo }, transaction);
	if (!p) return null;

	p.observacao = lerTexto(p.obs_descricao);
	// Textos do desktop com formatação (RTF): a tela avisa que a formatação se perde se o texto for alterado
	p.textos_formatados = Object.keys(TEXTOS).filter((campo) => ehRtf(textoBlob(p[campo])));
	for (const campo of Object.keys(TEXTOS)) p[campo] = lerTexto(p[campo]);
	delete p.obs_descricao;
	for (const c of ['esforco_estimado', 'esforco_real', 'custo_estimado', 'custo_real', 'receita_estimada', 'receita_real']) p[c] = decimal(p[c]);
	p.faturamento_estimado = Number(p.faturamento_estimado) || 0;
	p.qtde_clientes_estimado = Number(p.qtde_clientes_estimado) || 0;
	p.status_id = p.lig_id_status;
	p.rece_estimado = p.receita_estimada; // nome antigo (ordenação da listagem)

	const listas = await carregarListas(codigo, transaction);
	return {
		...p, ...listas, ...(await lerImplantacao(codigo, transaction)), ...(await lerModelo(codigo, transaction)),
		// Código no ProJuris (unidade de nível 2): fora do model, ver utils/projuris_campo.js
		projuris_id: await projuris.ler(db, `${PUBLICO}.projeto`, 'ID_PROJETO', codigo, transaction),
	};
}

/*
 * Listas do projeto, sem repetir (o desktop gravava sem conferir). Vínculo com registro que não existe mais na origem
 * aparece com `existe: false` (fica gravado: nada é apagado sem o usuário tirar da lista).
 */
async function carregarListas(codigo, transaction) {
	const [interessados, clientes, cidades] = await Promise.all([
		consultar(`SELECT i.LIG_ID_COLABORADOR codigo, COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) nome, TRIM(v.APELIDO) apelido,
				NULLIF(TRIM(v.TELEFONE), '') telefone, NULLIF(TRIM(v.CELULAR), '') celular, NULLIF(TRIM(v.EMAIL), '') email,
				IF(v.CODIGO IS NULL, 'N', 'S') existe, IF(v.ATIVO = 'N', 'N', 'S') ativo
			FROM (SELECT DISTINCT LIG_ID_COLABORADOR FROM ${PUBLICO}.projeto_interessado WHERE LIG_ID_PROJETO = :codigo) i
			LEFT JOIN ${PUBLICO}.cad_vend v ON v.CODIGO = i.LIG_ID_COLABORADOR
			ORDER BY v.CODIGO IS NULL, nome, i.LIG_ID_COLABORADOR`, { codigo }, transaction),
		consultar(`SELECT c.LIG_ID_CLIENTE codigo, TRIM(cl.NOME) nome, NULLIF(TRIM(cl.APELIDO), '') apelido, NULLIF(TRIM(cl.CPF), '') documento,
				NULLIF(TRIM(cl.CIDADE), '') cidade, NULLIF(TRIM(cl.ESTADO), '') uf, IF(cl.CODIGO IS NULL, 'N', 'S') existe, IF(cl.ATIVO = 'N', 'N', 'S') ativo
			FROM (SELECT DISTINCT LIG_ID_CLIENTE FROM ${PUBLICO}.projeto_cliente WHERE LIG_ID_PROJETO = :codigo) c
			LEFT JOIN ${PUBLICO}.cad_clie cl ON cl.CODIGO = c.LIG_ID_CLIENTE
			ORDER BY cl.CODIGO IS NULL, nome, c.LIG_ID_CLIENTE`, { codigo }, transaction),
		consultar(`SELECT c.CODIGO_IBGE codigo_ibge, TRIM(m.NOME) nome, e.SIGLA uf, IF(m.ID IS NULL, 'N', 'S') existe
			FROM (SELECT DISTINCT CODIGO_IBGE FROM ${PUBLICO}.projeto_cidades WHERE ID_PROJETO = :codigo) c
			LEFT JOIN ${PUBLICO}.municipios m ON m.CODIGO_IBGE = CAST(c.CODIGO_IBGE AS CHAR)
			LEFT JOIN ${PUBLICO}.estados e ON e.CODIGO = m.UF
			GROUP BY c.CODIGO_IBGE ORDER BY m.ID IS NULL, e.SIGLA, m.NOME`, { codigo }, transaction),
	]);
	return { interessados, clientes_vinculados: clientes, cidades };
}

const rotulo = (p) => `${p.id_projeto} - ${String(p.descricao || '').trim()}`;
const dataBr = (v) => { const d = dataValida(v); return d ? d.split('-').reverse().join('/') : null; };
const vinculo = (codigo, nome) => (Number(codigo) > 0 ? `${codigo} - ${nome || '(não encontrado)'}` : '');
const numeroBr = (v, casas = 2) => (v === null || v === undefined || v === '' ? '' : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas }));
const listaLog = (itens, chave, texto) => (itens || []).map((i) => `${i[chave]} - ${texto(i) || '(não encontrado)'}`).sort();
const paraLog = (p) => ({
	descricao: p.descricao,
	status: vinculo(p.lig_id_status, p.nome_status),
	ativo: p.ativo === 'N' ? 'Inativo' : 'Ativo',
	cliente: vinculo(p.lig_id_cliente, p.nome_cliente),
	centro_custo: vinculo(p.id_centrocusto, p.nome_centro_custo),
	responsavel: vinculo(p.lig_id_responsavel, p.nome_responsavel),
	fornecedor: vinculo(p.fornecedor_id, p.nome_fornecedor),
	...Object.fromEntries(DATAS.map((c) => [c, dataBr(p[c])])),
	...Object.fromEntries(DATAS_IMPLANTACAO.map((c) => [c, dataBr(p[c])])),
	...Object.fromEntries(Object.keys(PLANEJAMENTO).map((c) => [c, numeroBr(p[c])])),
	justificativa: p.justificativa || '', premissas: p.premissas || '', restricoes: p.restricoes || '',
	qtde_clientes_estimado: Number(p.qtde_clientes_estimado) ? String(p.qtde_clientes_estimado) : '',
	faturamento_estimado: Number(p.faturamento_estimado) ? numeroBr(p.faturamento_estimado) : '',
	grupo_cliente: vinculo(p.grupo_cliente_id, p.nome_grupo_cliente),
	grupo_produto: vinculo(p.grupo_produto_id, p.nome_grupo_produto),
	data_aprovacao: dataBr(p.data_aprovacao),
	interessados: listaLog(p.interessados, 'codigo', (i) => i.nome),
	clientes_vinculados: listaLog(p.clientes_vinculados, 'codigo', (i) => i.nome),
	cidades: listaLog(p.cidades, 'codigo_ibge', (i) => (i.nome ? `${i.nome}/${i.uf || ''}` : '')),
	observacao: p.observacao || '',
	projuris_id: p.projuris_id,
	modelo: p.modelo === 'S' ? 'Sim' : 'Não',
	modelo_origem: p.modelo_origem_id ? `${p.modelo_origem_id} - ${p.nome_modelo_origem || '(excluído)'}` : '',
});

// Códigos de uma lista do corpo (números ou objetos { codigo } / { codigo_ibge }), sem repetir
function codigosDaLista(valor, chave = 'codigo') {
	if (!Array.isArray(valor)) return null;
	const lista = valor.map((v) => (v && typeof v === 'object' ? v[chave] ?? v.codigo : v)).map((v) => Number(v));
	return { validos: [...new Set(lista.filter((v) => Number.isInteger(v) && v > 0))], invalidos: lista.some((v) => !Number.isInteger(v) || v <= 0) };
}

/**
 * Confere e monta os dados gravados pela tela. atual: projeto salvo (alteração), para só conferir o que mudou,
 * manter a forma de "sem vínculo" que já está gravada (0 ou NULL) e o que não veio no corpo.
 */
async function montarDados(body, atual = null) {
	const problemas = [];
	const descricao = String(body.descricao || '').trim();
	if (!descricao) problemas.push('Informe a descrição');
	else if (descricao.length > 100) problemas.push('A descrição deve ter até 100 caracteres');
	else if (!atual || descricao.toUpperCase() !== String(atual.descricao || '').trim().toUpperCase()) {
		// Sem diferenciar maiúsculas de minúsculas; os repetidos que já existem ficam
		const [repetido] = await consultar(`SELECT ID_PROJETO id FROM ${PUBLICO}.projeto WHERE UPPER(TRIM(DESCRICAO)) = :descricao AND ID_PROJETO <> :id LIMIT 1`,
			{ descricao: descricao.toUpperCase(), id: atual ? atual.id_projeto : 0 });
		if (repetido) problemas.push(`Já existe um projeto com esta descrição (código ${repetido.id})`);
	}

	// Status obrigatório, só os de projeto (como o desktop). Na alteração sem o campo no corpo, fica o gravado.
	const veioStatus = !atual || temCampo(body, 'status_id');
	const status = veioStatus ? numero(body.status_id) : numero(atual.lig_id_status);
	if (veioStatus) {
		if (!Number.isInteger(status) || status < 0) problemas.push('Status: código inválido');
		else if (!status) {
			const opcoes = (await statusDeProjeto()).filter((s) => s.ativo === 'S');
			problemas.push(opcoes.length ? 'Escolha o status do projeto'
				: 'Não há status de projeto cadastrado: cadastre um em Cadastros > Status marcando "Projetos" (em "Outros módulos") antes de gravar o projeto');
		} else if (!atual || status !== numero(atual.lig_id_status)) {
			const [s] = await consultar(`${SQL_STATUS_PROJETO()} AND CODIGO = :codigo`, { codigo: status }).catch(() => []);
			const [qualquer] = s ? [s] : await consultar(`SELECT CODIGO FROM ${PUBLICO}.cad_status WHERE CODIGO = :codigo`, { codigo: status });
			if (!qualquer) problemas.push(`Status ${status} não encontrado`);
			else if (!s) problemas.push(`O status ${status} não é um status de projeto (marque "Projetos" no cadastro do status)`);
			else if (s.ativo === 'N') problemas.push(`Status ${status} está inativo`);
		}
	}

	const conferir = async (valor, anterior, sql, nome) => {
		if (!Number.isInteger(valor) || valor < 0) return problemas.push(`${nome}: código inválido`);
		if (valor > 0 && valor !== numero(anterior)) {
			const [linha] = await consultar(sql, { codigo: valor });
			if (!linha) problemas.push(`${nome} ${valor} não encontrado`);
			else if (linha.ativo === 'N') problemas.push(`${nome} ${valor} está inativo`);
		}
	};
	// Vínculos simples: o que não vem no corpo (alteração) fica como está
	const campoVinculo = (campo, anterior) => (!atual || temCampo(body, campo) ? numero(body[campo]) : numero(anterior));
	const cliente = numero(body.cliente_id);
	const centro = numero(body.centro_custo_id);
	const responsavel = numero(body.responsavel_id);
	const fornecedor = campoVinculo('fornecedor_id', atual && atual.fornecedor_id);
	const grupoCliente = campoVinculo('grupo_cliente_id', atual && atual.grupo_cliente_id);
	const grupoProduto = campoVinculo('grupo_produto_id', atual && atual.grupo_produto_id);
	await conferir(cliente, atual && atual.lig_id_cliente, `SELECT CODIGO, ATIVO ativo FROM ${PUBLICO}.cad_clie WHERE CODIGO = :codigo`, 'Cliente');
	await conferir(centro, atual && atual.id_centrocusto, `SELECT CODIGO, ATIVO ativo FROM ${PRINCIPAL}.centro_custo WHERE CODIGO = :codigo`, 'Centro de custo');
	await conferir(responsavel, atual && atual.lig_id_responsavel, `SELECT CODIGO, ATIVO ativo FROM ${PUBLICO}.cad_vend WHERE CODIGO = :codigo`, 'Responsável');
	await conferir(fornecedor, atual && atual.fornecedor_id, `SELECT CODIGO, ATIVO ativo FROM ${PUBLICO}.cad_forn WHERE CODIGO = :codigo`, 'Fornecedor');
	await conferir(grupoCliente, atual && atual.grupo_cliente_id, `SELECT CODIGO, ATIVO ativo FROM ${PUBLICO}.redes_grupos WHERE CODIGO = :codigo`, 'Grupo de clientes');
	await conferir(grupoProduto, atual && atual.grupo_produto_id, `SELECT CODIGO, ATIVO ativo FROM ${PUBLICO}.cad_pgru WHERE CODIGO = :codigo`, 'Grupo de produtos');
	if (!responsavel && (await regras()).exigir_responsavel) {
		problemas.push('Informe o responsável pelo projeto (exigido em Parâmetros do sistema > Projetos)');
	}

	const datas = {};
	const implantacao = {};
	for (const campo of [...DATAS, ...DATAS_IMPLANTACAO]) {
		const v = body[campo];
		const destino = DATAS_IMPLANTACAO.includes(campo) ? implantacao : datas;
		// VT, survey e projeto: quem não manda o campo (outra tela, versão antiga) mantém o que está gravado
		if (v === undefined && atual && destino === implantacao) { implantacao[campo] = dataValida(atual[campo]); continue; }
		if (v === undefined || v === null || v === '') { destino[campo] = null; continue; }
		if (!dataValida(v) || Number.isNaN(Date.parse(v))) { problemas.push(`${ROTULOS[campo]}: data inválida`); continue; }
		destino[campo] = String(v).slice(0, 10);
	}
	// Base sem o script_projeto_vt_survey.sql: as datas de VT, survey e projeto ainda não podem ser gravadas
	if (Object.values(implantacao).some(Boolean) && !(await filtrosProjeto.temDatasImplantacao())) {
		problemas.push('As datas de visita técnica, survey e projeto ainda não estão disponíveis nesta base; peça ao suporte para atualizar o banco');
	}
	// O fim não pode ser antes do início (só confere quando uma das datas mudou: os registros antigos ficam)
	const mudou = (a, b) => !atual || datas[a] !== dataValida(atual[a]) || datas[b] !== dataValida(atual[b]);
	if (datas.data_inicio_estimado && datas.data_fim_estimado && datas.data_fim_estimado < datas.data_inicio_estimado && mudou('data_inicio_estimado', 'data_fim_estimado')) {
		problemas.push('O fim estimado não pode ser antes do início estimado');
	}
	if (datas.data_inicio_real && datas.data_fim_real && datas.data_fim_real < datas.data_inicio_real && mudou('data_inicio_real', 'data_fim_real')) {
		problemas.push('O fim real não pode ser antes do início real');
	}

	const dados = {
		DESCRICAO: descricao,
		ATIVO: body.ativo === 'N' ? 'N' : 'S',
		...Object.fromEntries(DATAS.map((c) => [c.toUpperCase(), datas[c]])),
	};

	// "Sem vínculo" como o desktop grava; na alteração mantém a forma (0 ou NULL) que já está
	const vazio = (anterior, padrao) => (atual && (anterior === null || anterior === undefined || Number(anterior) === 0) ? anterior : padrao);
	dados.LIG_ID_CLIENTE = cliente || 0;
	dados.ID_CENTROCUSTO = centro || vazio(atual && atual.id_centrocusto, 0);
	dados.LIG_ID_RESPONSAVEL = responsavel || vazio(atual && atual.lig_id_responsavel, null);
	if (veioStatus) dados.LIG_ID_STATUS = status || null;
	if (!atual || temCampo(body, 'fornecedor_id')) dados.FORNECEDOR_ID = fornecedor || vazio(atual && atual.fornecedor_id, null);
	if (!atual || temCampo(body, 'grupo_cliente_id')) dados.LIG_ID_GRUPO_CLIENTE = grupoCliente || 0;
	if (!atual || temCampo(body, 'grupo_produto_id')) dados.LIG_ID_GRUPO_PRODUTO = grupoProduto || 0;

	// Planejamento (vazio = NULL, como o desktop deixa)
	for (const [campo, regra] of Object.entries(PLANEJAMENTO)) {
		if (atual && !temCampo(body, campo)) continue;
		const v = body[campo];
		if (v === undefined || v === null || String(v).trim() === '') { dados[regra.coluna] = null; continue; }
		const n = Number(String(v).trim().replace(',', '.'));
		if (!Number.isFinite(n)) problemas.push(`${ROTULOS[campo]}: valor inválido`);
		else if (n < regra.min) problemas.push(`${ROTULOS[campo]}: o valor não pode ser negativo`);
		else if (n > regra.max) problemas.push(`${ROTULOS[campo]}: valor acima do permitido (${numeroBr(regra.max)})`);
		else dados[regra.coluna] = Math.round(n * 100) / 100;
	}

	// Outras informações
	if (!atual || temCampo(body, 'qtde_clientes_estimado')) {
		const v = String(body.qtde_clientes_estimado ?? '').trim();
		const n = v === '' ? 0 : Number(v);
		if (!Number.isInteger(n) || n < 0 || n > 2147483647) problemas.push('Quantidade estimada de clientes: informe um número inteiro');
		else dados.QTDE_CLIENTE_ESTIMADO = n;
	}
	if (!atual || temCampo(body, 'faturamento_estimado')) {
		const v = String(body.faturamento_estimado ?? '').trim().replace(',', '.');
		const n = v === '' ? 0 : Number(v);
		if (!Number.isFinite(n)) problemas.push('Faturamento estimado: valor inválido');
		else if (n < 0) problemas.push('Faturamento estimado: o valor não pode ser negativo');
		else if (n > 99999999.99) problemas.push('Faturamento estimado: valor acima do permitido (99.999.999,99)');
		else dados.FATURAMENTO_ESTIMADO = Math.round(n * 100) / 100;
	}
	if (!atual || temCampo(body, 'data_aprovacao')) {
		const v = body.data_aprovacao;
		if (v === undefined || v === null || v === '') dados.DATA_APROVACAO = '0000-00-00';
		else if (!dataValida(v) || Number.isNaN(Date.parse(v))) problemas.push(`${ROTULOS.data_aprovacao}: data inválida`);
		else dados.DATA_APROVACAO = String(v).slice(0, 10);
	}

	// Textos: só regravados quando mudam (o do desktop é RTF: sem mudança, a formatação fica)
	const textos = { observacao: 'OBS_DESCRICAO', ...TEXTOS };
	for (const [campo, coluna] of Object.entries(textos)) {
		if (atual && !temCampo(body, campo)) continue;
		const texto = String(body[campo] ?? '').replace(/\r\n?/g, '\n').replace(/\s+$/, '');
		if (texto.length > MAX_TEXTO) { problemas.push(`${ROTULOS[campo]}: o texto deve ter até 60.000 caracteres`); continue; }
		if (!atual || texto !== String(atual[campo] || '').replace(/\s+$/, '')) dados[coluna] = gravarTexto(texto);
	}

	const listas = await montarListas(body, atual, problemas);
	const pj = projuris.doCorpo(body, 'numero');
	if (pj.problema) problemas.push(pj.problema);
	return { dados, implantacao, listas, problemas, projuris: pj };
}

/*
 * Listas do corpo (interessados, clientes_vinculados, cidades): null = não veio (fica como está). Confere só os
 * códigos novos (os já gravados ficam, mesmo inativos ou sem origem).
 */
async function montarListas(body, atual, problemas) {
	const listas = {};
	const definicoes = [
		{ campo: 'interessados', nome: 'Interessado', atuais: atual ? atual.interessados.map((i) => Number(i.codigo)) : [],
			sql: `SELECT CODIGO codigo, ATIVO ativo FROM ${PUBLICO}.cad_vend WHERE CODIGO IN (:codigos)` },
		{ campo: 'clientes_vinculados', nome: 'Cliente vinculado', atuais: atual ? atual.clientes_vinculados.map((i) => Number(i.codigo)) : [],
			sql: `SELECT CODIGO codigo, ATIVO ativo FROM ${PUBLICO}.cad_clie WHERE CODIGO IN (:codigos)` },
		{ campo: 'cidades', nome: 'Cidade (IBGE)', chave: 'codigo_ibge', atuais: atual ? atual.cidades.map((i) => Number(i.codigo_ibge)) : [],
			sql: `SELECT CAST(CODIGO_IBGE AS UNSIGNED) codigo, 'S' ativo FROM ${PUBLICO}.municipios WHERE CODIGO_IBGE IN (:textos)` },
	];
	for (const d of definicoes) {
		if (atual && !temCampo(body, d.campo)) { listas[d.campo] = null; continue; }
		const lista = codigosDaLista(body[d.campo] ?? [], d.chave);
		if (!lista) { problemas.push(`${ROTULOS[d.campo]}: lista inválida`); continue; }
		if (lista.invalidos) problemas.push(`${ROTULOS[d.campo]}: há código inválido na lista`);
		const novos = lista.validos.filter((c) => !d.atuais.includes(c));
		if (novos.length) {
			const achados = await consultar(d.sql, { codigos: novos, textos: novos.map(String) });
			for (const c of novos) {
				const linha = achados.find((a) => Number(a.codigo) === c);
				if (!linha) problemas.push(d.chave ? `Cidade com o código IBGE ${c} não encontrada` : `${d.nome} ${c} não encontrado`);
				else if (linha.ativo === 'N') problemas.push(`${d.nome} ${c} está inativo`);
			}
		}
		listas[d.campo] = { codigos: lista.validos, novos, removidos: d.atuais.filter((c) => !lista.validos.includes(c)) };
	}
	// PROJETO_CIDADES_IGUAIS = N: a cidade nova não pode estar em outro projeto (como o desktop ao incluir a cidade)
	if (listas.cidades && listas.cidades.novos.length && (await regras()).cidade_em_um_projeto) {
		const outras = await consultar(`SELECT c.CODIGO_IBGE ibge, MIN(c.ID_PROJETO) projeto, (SELECT TRIM(m.NOME) FROM ${PUBLICO}.municipios m WHERE m.CODIGO_IBGE = CAST(c.CODIGO_IBGE AS CHAR) LIMIT 1) nome
			FROM ${PUBLICO}.projeto_cidades c WHERE c.CODIGO_IBGE IN (:novos) AND c.ID_PROJETO <> :id GROUP BY c.CODIGO_IBGE`,
		{ novos: listas.cidades.novos, id: atual ? atual.id_projeto : 0 });
		for (const o of outras) {
			problemas.push(`A cidade ${o.nome || o.ibge} já está no projeto ${o.projeto} (Parâmetros do sistema > Projetos não permite a mesma cidade em mais de um projeto)`);
		}
	}
	return listas;
}

const LISTAS = {
	interessados: { tabela: 'projeto_interessado', projeto: 'LIG_ID_PROJETO', coluna: 'LIG_ID_COLABORADOR' },
	clientes_vinculados: { tabela: 'projeto_cliente', projeto: 'LIG_ID_PROJETO', coluna: 'LIG_ID_CLIENTE' },
	cidades: { tabela: 'projeto_cidades', projeto: 'ID_PROJETO', coluna: 'CODIGO_IBGE' },
};
/** Grava as listas que vieram: inclui os novos e tira os removidos (com as repetições deles); o resto fica. */
async function gravarListas(codigo, listas, transaction) {
	for (const [campo, l] of Object.entries(listas)) {
		if (!l) continue;
		const t = LISTAS[campo];
		if (l.removidos.length) {
			await executar(`DELETE FROM ${PUBLICO}.${t.tabela} WHERE ${t.projeto} = :codigo AND ${t.coluna} IN (:removidos)`, { codigo, removidos: l.removidos }, transaction);
		}
		for (const c of l.novos) {
			await executar(`INSERT INTO ${PUBLICO}.${t.tabela} (${t.projeto}, ${t.coluna}) VALUES (:codigo, :c)`, { codigo, c }, transaction);
		}
	}
}

/*
 * Datas da implantação (VT, survey e projeto concluído), gravadas à parte: as colunas vêm do script_projeto_vt_survey.sql
 * e o modelo é usado por várias telas, que não podem falhar nas bases sem o script.
 */
async function lerImplantacao(codigo, transaction) {
	const vazio = Object.fromEntries(DATAS_IMPLANTACAO.map((c) => [c, null]));
	if (!(await filtrosProjeto.temDatasImplantacao())) return vazio;
	const [linha] = await consultar(`SELECT ${dataSql('DATA_VISITA_TECNICA', 'data_visita_tecnica')}, ${dataSql('DATA_SURVEY', 'data_survey')}, ${dataSql('DATA_PROJETO', 'data_projeto')}
		FROM ${PUBLICO}.projeto WHERE ID_PROJETO = :codigo`, { codigo }, transaction);
	return Object.fromEntries(DATAS_IMPLANTACAO.map((c) => [c, linha ? dataValida(String(linha[c] || '')) : null]));
}
/** Modelo de projeto (MODELO e MODELO_ORIGEM_ID, script_projetos_modelos.sql): fora do model, como a implantação. */
async function lerModelo(codigo, transaction) {
	if (!(await filtrosProjeto.temModelo())) return { modelo: 'N', modelo_origem_id: null, nome_modelo_origem: null, modelos_disponiveis: false };
	const [linha] = await consultar(`SELECT p.MODELO modelo, NULLIF(p.MODELO_ORIGEM_ID, 0) modelo_origem_id,
			(SELECT TRIM(m.DESCRICAO) FROM ${PUBLICO}.projeto m WHERE m.ID_PROJETO = p.MODELO_ORIGEM_ID AND p.MODELO_ORIGEM_ID > 0) nome_modelo_origem
		FROM ${PUBLICO}.projeto p WHERE p.ID_PROJETO = :codigo`, { codigo }, transaction);
	return { modelo: linha && linha.modelo === 'S' ? 'S' : 'N', modelo_origem_id: linha ? linha.modelo_origem_id : null,
		nome_modelo_origem: linha ? linha.nome_modelo_origem : null, modelos_disponiveis: true };
}

/**
 * Marcação "Modelo de projeto" pedida no corpo: null = não muda (campo ausente, igual ao gravado ou base sem a coluna).
 * Marcar ou desmarcar exige 1023.06 (403 pelo chamador).
 */
async function modeloPedido(body, atual) {
	if (!temCampo(body, 'modelo') || !(await filtrosProjeto.temModelo())) return null;
	const novo = String(body.modelo || '').toUpperCase() === 'S' ? 'S' : 'N';
	const anterior = atual ? (atual.modelo === 'S' ? 'S' : 'N') : 'N';
	return novo === anterior ? null : novo;
}
function semPermissaoModelos(res) {
	return res.status(403).json({
		message: `Você não tem permissão para marcar ou desmarcar modelos de projeto.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar Modelos de projeto (1023.06)</small>`,
	});
}

async function gravarImplantacao(codigo, implantacao, transaction) {
	if (!(await filtrosProjeto.temDatasImplantacao())) return;
	await executar(`UPDATE ${PUBLICO}.projeto SET DATA_VISITA_TECNICA = :data_visita_tecnica, DATA_SURVEY = :data_survey,
		DATA_PROJETO = :data_projeto WHERE ID_PROJETO = :codigo`, { ...implantacao, codigo }, transaction);
}

/** Roda a gravação numa transação (projeto + listas + implantação + ProJuris juntos). */
async function emTransacao(fn) {
	const transaction = await db.transaction();
	try {
		const r = await fn(transaction);
		await transaction.commit();
		return r;
	} catch (erro) {
		await transaction.rollback().catch(() => {});
		throw erro;
	}
}

module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		// Busca usada pelos modais de outras telas: descrição ou código ("12," = código exato)
		const where = helper.tratarBuscaTextoOuCodigo(q.texto, ['descricao'], [], 'id_projeto');
		if (q.id_projeto !== undefined && q.id_projeto !== '') where.push({ id_projeto: { [Op.like]: `%${q.id_projeto}%` } });
		if (['S', 'N'].includes(q.ativo)) where.push({ ativo: q.ativo });
		if (q.data_inicial) where.push({ data_cadastro: { [Op.gte]: q.data_inicial } });
		if (q.data_final) where.push({ data_cadastro: { [Op.lte]: q.data_final } });
		if (Number(q.cliente_id) > 0) where.push({ lig_id_cliente: Number(q.cliente_id) });
		if (Number(q.status_id) > 0) where.push({ lig_id_status: Number(q.status_id) });
		// Busca do Painel do projeto: meus=1 = responsável ou interessado (a regra da carteira); codigos=1,2,3 = os projetos
		// recentes do usuário (guardados no navegador), devolvidos na ordem pedida
		const u = Number(req.userId) || 0;
		if (['1', 'S', 's', 'true', 'sim'].includes(String(q.meus || ''))) {
			where.push(Sequelize.literal(`(COALESCE(projeto.LIG_ID_RESPONSAVEL, 0) = ${u} OR EXISTS (SELECT 1 FROM ${PUBLICO}.projeto_interessado ip WHERE ip.LIG_ID_PROJETO = projeto.ID_PROJETO AND ip.LIG_ID_COLABORADOR = ${u}))`));
		}
		const codigos = String(q.codigos || '').split(',').map((c) => Number(helper.verificarDecodificarPk(c.trim()))).filter((c) => Number.isInteger(c) && c > 0).slice(0, 50);
		if (q.codigos !== undefined && q.codigos !== '') where.push({ id_projeto: codigos.length ? { [Op.in]: codigos } : 0 });
		// Modelos de projeto: fora da listagem e das buscas; modelo=S lista só os modelos, modelo=todos os dois. Os
		// códigos pedidos (projetos recentes do Painel) vêm como estão.
		const modelo = q.codigos !== undefined && q.codigos !== '' && q.modelo === undefined ? 'todos' : q.modelo;
		const condicaoModelo = await filtrosProjeto.condicaoModelo('projeto', modelo);
		if (condicaoModelo) where.push(Sequelize.literal(condicaoModelo));

		// Movimento só das empresas liberadas para o usuário (Colaboradores > Liberação de filial)
		const filial = await filiais.condicao(req, 'x.FILIAL');
		const permitido = await filtrosProjeto.permitido(req);

		// Filtro avançado (JSON, catálogo em ./projeto_filtros.js)
		if (q.avancado) {
			try {
				const compilado = compilar(q.avancado, await filtrosProjeto.camposDisponiveis(filial), { permitido });
				if (compilado.sql) where.push({ [Op.and]: Sequelize.literal(sqlComValores(compilado, (v) => Projeto.sequelize.escape(v))) });
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}
		const total = await Projeto.count({ where: { [Op.and]: where } });
		if (q.somente_total === '1') return res.json({ total });

		// Colunas escolhidas na grid que não são atributos do cadastro (devolvidas como col_<chave>)
		const catalogo = await filtrosProjeto.colunasDisponiveis(filial);
		const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido).filter((c) => catalogo[c].sql) : [];

		// Ordem: JSON [{campo, ordem}] ou objeto (modais antigos); padrão: código decrescente (como antes)
		let order = codigos.length ? [[Sequelize.literal(`FIELD(projeto.ID_PROJETO, ${codigos.join(',')})`), 'ASC']] : [['id_projeto', 'DESC']];
		try {
			let pedida = typeof q.ordem === 'string' ? JSON.parse(q.ordem || '[]') : q.ordem;
			if (pedida && !Array.isArray(pedida)) pedida = [pedida];
			pedida = pedida && pedida[0];
			const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
			if (pedida && ORDENACOES[pedida.campo]) {
				order = [[ORDENACOES[pedida.campo], direcao], ['id_projeto', 'DESC']];
			} else if (pedida && extras.includes(pedida.campo)) {
				order = [[Sequelize.literal(`\`col_${pedida.campo}\``), direcao], ['id_projeto', 'DESC']];
			}
		} catch (e) { /* ordem inválida: usa a padrão */ }

		const atributos = [...EXTRAS(filial), ...CARTAO_BUSCA(u), ...extras.map((c) => [Sequelize.literal(catalogo[c].sql), `col_${c}`])];
		// Marca de modelo (Mais ações: "Salvar como modelo" × "Novo projeto a partir deste modelo")
		if (await filtrosProjeto.temModelo()) atributos.push([Sequelize.literal(`IF(projeto.MODELO = 'S', 'S', 'N')`), 'modelo']);
		const condicao = { where: { [Op.and]: where }, order, attributes: { include: atributos } };
		const limit = q.limit === undefined || q.limit === '' ? 100 : parseInt(q.limit, 10);
		if (limit > 0) {
			condicao.limit = limit;
			condicao.offset = Math.max(parseInt(q.offset, 10) || 0, 0);
		}

		res.json({ total, data: await Projeto.findAll(condicao) });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

/** GET /projeto/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosProjeto.catalogo(req, res);

/** GET /projeto/regras — regras do cadastro vindas dos parâmetros do desktop e os status de projeto. */
module.exports.regras = async function (req, res) {
	try {
		const status = await statusDeProjeto();
		res.json({ ...(await regras()), status, tem_status: status.some((s) => s.ativo === 'S'), modelos: await filtrosProjeto.temModelo() });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

/** GET /projeto/status — status de projeto (cad_status com "Projetos" marcado), ativos primeiro. */
module.exports.status = async function (req, res) {
	try {
		const data = await statusDeProjeto();
		res.json({ total: data.length, data });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

/**
 * GET /projeto/:id — o projeto com os nomes dos vínculos, os textos, as listas, onde é usado ("Em uso") e o realizado
 * do planejamento (contas a pagar/receber do projeto, só das empresas liberadas; bloqueado sem 115.01/102.01).
 * Projeto inexistente responde 200 com null, como antes (telas antigas tratam assim).
 */
module.exports.read = async function (req, res) {
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const projeto = codigo ? await carregar(codigo, await filiais.condicao(req, 'x.FILIAL')) : null;
		if (!projeto) return res.json(null);
		res.json({ ...projeto, usos: await emUso(USOS(), { codigo }), realizado: await resumoProjeto.financeiro(req, codigo) });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

/** GET /projeto/:id/resumo — painel de prévia da listagem (ver ./projeto_resumo.js). */
module.exports.resumo = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_CONSULTAR, req.userId)) return semPermissao(res, 'consultar', 'Consultar (1023.01)');
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const projeto = codigo ? await carregar(codigo, await filiais.condicao(req, 'x.FILIAL')) : null;
		if (!projeto) return res.status(404).json({ message: 'Projeto não encontrado.' });
		// Saúde (gestão de projetos, etapa 6): a mesma do painel e do Resumo dos projetos; null se indisponível
		const ind = await require('./projeto_analise')._interno.indicadoresDoProjeto(req, codigo, { podePagar: false });
		res.json({
			...(await resumoProjeto.montar(req, projeto, await regras())),
			saude: ind ? ind.saude : null,
			modelo: projeto.modelos_disponiveis ? projeto.modelo : null, modelo_origem: projeto.modelo_origem_id ? { codigo: projeto.modelo_origem_id, nome: projeto.nome_modelo_origem || null } : null,
		});
	} catch (erro) {
		console.log(erro);
		res.status(500).json({ message: 'Erro ao montar o resumo do projeto.' });
	}
}

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (1023.02)');
	try {
		const modelo = await modeloPedido(req.body || {}, null);
		if (modelo && !await helper.verificarPermissao(PERMISSAO_MODELOS, req.userId)) return semPermissaoModelos(res);
		const { dados, implantacao, listas, problemas, projuris: pj } = await montarDados(req.body || {});
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });

		dados.DATA_CADASTRO = hoje();
		if (modelo) dados.MODELO = modelo;
		const projeto = await emTransacao(async (transaction) => {
			const colunas = Object.keys(dados);
			const [id] = await db.query(`INSERT INTO ${PUBLICO}.projeto (${colunas.join(', ')}) VALUES (${colunas.map((c) => `:${c}`).join(', ')})`,
				{ replacements: dados, type: QueryTypes.INSERT, transaction });
			await gravarListas(id, listas, transaction);
			await gravarImplantacao(id, implantacao, transaction);
			if (pj.veio && pj.valor !== null) await projuris.gravar(db, `${PUBLICO}.projeto`, 'ID_PROJETO', id, pj.valor, transaction);
			return carregar(id, '', transaction);
		});
		await auditoria.registrar(req, { ...LOG, registroId: projeto.id_projeto, acao: 'I', depois: paraLog(projeto), descricao: rotulo(projeto) });
		res.json(projeto);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (1023.03)');
	const id = req.params.id;
	try {
		const codigo = Number(helper.verificarDecodificarPk(id)) || 0;
		const atual = codigo ? await carregar(codigo) : null;
		if (!atual) return res.status(404).json({ message: `Projeto ${id} não encontrado.` });

		const modelo = await modeloPedido(req.body || {}, atual);
		if (modelo && !await helper.verificarPermissao(PERMISSAO_MODELOS, req.userId)) return semPermissaoModelos(res);
		const { dados, implantacao, listas, problemas, projuris: pj } = await montarDados(req.body || {}, atual);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });
		if (modelo) dados.MODELO = modelo;

		// Só os campos da tela (e os que vieram no corpo): os demais campos do desktop ficam como estão
		const projeto = await emTransacao(async (transaction) => {
			await executar(`UPDATE ${PUBLICO}.projeto SET ${Object.keys(dados).map((c) => `${c} = :${c}`).join(', ')} WHERE ID_PROJETO = :codigo`, { ...dados, codigo }, transaction);
			await gravarListas(codigo, listas, transaction);
			await gravarImplantacao(codigo, implantacao, transaction);
			if (pj.veio) await projuris.gravar(db, `${PUBLICO}.projeto`, 'ID_PROJETO', codigo, pj.valor, transaction);
			return carregar(codigo, '', transaction);
		});
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: paraLog(atual), depois: paraLog(projeto), descricao: rotulo(projeto) });
		res.json(projeto);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir', 'Excluir (1023.04)');
	const id = req.params.id;
	const codigos = [...new Set(String(id).split(',').map((valor) => Number(helper.verificarDecodificarPk(valor)) || 0).filter((c) => c > 0))];
	try {
		const projetos = [];
		for (const codigo of codigos) {
			const p = await carregar(codigo);
			if (p) projetos.push(p);
		}
		if (!projetos.length) return res.status(404).json({ message: `Projeto(s) ${id} não encontrado(s).` });

		// Tudo ou nada: se algum estiver em uso, nenhum é excluído (o caminho é inativar)
		const bloqueados = [];
		for (const p of projetos) {
			const usos = await emUso(USOS(), { codigo: p.id_projeto });
			if (usos.length) bloqueados.push(`${rotulo(p)}: ${usos.join(', ')}`);
		}
		if (bloqueados.length) {
			return res.status(409).json({ message: `Nenhum projeto foi excluído: projeto em uso não pode ser excluído; desmarque-o ou inative o cadastro. ${bloqueados.join('; ')}`, bloqueados });
		}

		// Interessados, clientes vinculados e cidades saem junto (partes do projeto)
		const lista = projetos.map((p) => p.id_projeto);
		await emTransacao(async (transaction) => {
			for (const t of Object.values(LISTAS)) await executar(`DELETE FROM ${PUBLICO}.${t.tabela} WHERE ${t.projeto} IN (:lista)`, { lista }, transaction);
			await executar(`DELETE FROM ${PUBLICO}.projeto WHERE ID_PROJETO IN (:lista)`, { lista }, transaction);
		});
		for (const p of projetos) await auditoria.registrar(req, { ...LOG, registroId: p.id_projeto, acao: 'E', antes: paraLog(p), descricao: rotulo(p) });
		res.json({ message: `${projetos.length} projeto(s) removido(s).` });
	} catch (erro) {
		const tabela = referenciaBloqueada(erro);
		if (tabela) return res.status(409).json({ message: `O projeto não pode ser excluído porque ainda é usado na tabela ${tabela} do MaestriaTech desktop; inative o cadastro.` });
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

// Leitura completa e regras do cadastro, usadas também pelo Painel do projeto (./projeto_analise.js)
module.exports.carregar = carregar;
module.exports.regrasCadastro = regras;

module.exports._interno = {
	montarDados, lerTexto, gravarTexto, codigosDaLista, USOS, paraLog, rotulo, LOG, regras, emTransacao, consultar, executar,
	semPermissao, semPermissaoModelos, CAMINHO_PERMISSAO, PERMISSAO_CONSULTAR, PERMISSAO_NOVO, PERMISSAO_MODELOS, dataValida, hoje,
};
