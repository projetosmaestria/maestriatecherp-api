const { QueryTypes } = require('sequelize');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const principal = require('../../databases/sq_principal');
const filiais = require('../../utils/filiais_usuario');
const { colunaNomeEmpresa } = require('../compra/setor_filtros');
const regras = require('../../utils/transacao_regras');
const notas = require('../../utils/notas_debito_credito');

/*
 * Filtro avançado e colunas da grid da listagem de Cadastros > Transações (controllers/geral/transacoes.js, tela=1).
 * A listagem usa o Sequelize sobre transacoes (banco principal, apelido "transacoes"); o par FILIAL + CODIGO é o que
 * notas, pedidos e liberações por vendedor guardam. Mantenha CAMPOS e COLUNAS alinhados ao incluir campos.
 *
 * Só leitura: nenhuma regra de cálculo de imposto passa por aqui.
 */

const T = 'transacoes';
const PRI = () => bancoEmpresa.banco('principal');

const TIPOS = { V: 'Venda/Prestação de serviços', C: 'Compra/Aquisição', D: 'Devolução', T: 'Transferência', O: 'Outras entradas/saídas', H: 'Conhecimento de transporte', L: 'Complemento', P: 'Permuta' };
const ENT_SAI = { E: 'Entrada', S: 'Saída' };
const CLI_FOR = { C: 'Cliente', F: 'Fornecedor' };
const ESTOQUE = { S: 'Conforme a série', I: 'Estoque inventariado', R: 'Estoque real' };
const GERA_CREDITO = { NAO_GERAR: 'Não gera', CREDITO: 'Crédito', DEBITO: 'Débito', CONTA_RECEBER: 'Conta a receber', CONTA_PAGAR: 'Conta a pagar' };
const TIPO_PESSOA = { INDIFERENTE: 'Indiferente', FISICA: 'Pessoa física', JURIDICA: 'Pessoa jurídica' };
// Notas de débito e de crédito (colunas TIPO_NOTA_DEBITO e TIPO_NOTA_CREDITO, os tipos do desktop); NAO = coluna vazia (não é)
const TIPO_NOTA_DEBITO = notas.descricoes(notas.TIPOS_NOTA_DEBITO);
const TIPO_NOTA_CREDITO = notas.descricoes(notas.TIPOS_NOTA_CREDITO);

const sn = (coluna) => `IF(${T}.${coluna} = 'S', 'S', 'N')`;
const nome = (tabela, coluna) => `(SELECT x.NOME FROM ${PRI()}.${tabela} x WHERE x.CODIGO = ${T}.${coluna} LIMIT 1)`;
const SERIES = () => `(SELECT GROUP_CONCAT(s.NOME ORDER BY FIELD(s.CODIGO, ${T}.SERIE1, ${T}.SERIE2, ${T}.SERIE3, ${T}.SERIE4, ${T}.SERIE5) SEPARATOR ', ')
	FROM ${PRI()}.series s WHERE s.FILIAL = ${T}.FILIAL AND s.CODIGO IN (${T}.SERIE1, ${T}.SERIE2, ${T}.SERIE3, ${T}.SERIE4, ${T}.SERIE5) AND s.CODIGO > 0)`;
const QTD_CFOPS = `((${T}.CFOP01 > 0) + (${T}.CFOP02 > 0) + (${T}.CFOP03 > 0) + (${T}.CFOP04 > 0) + (${T}.CFOP05 > 0) + (${T}.CFOP06 > 0) + (${T}.CFOP07 > 0) + (${T}.CFOP08 > 0))`;
const NOTAS = () => `(SELECT COUNT(*) FROM ${PRI()}.cad_nf n WHERE n.TRANSACAO = ${T}.CODIGO AND n.FILIAL = ${T}.FILIAL)`;
const PEDIDOS = () => `(SELECT COUNT(*) FROM ${PRI()}.cad_orca o WHERE o.TRANSACAO = ${T}.CODIGO AND o.FILIAL = ${T}.FILIAL)`;
const VENDEDORES = () => `(SELECT COUNT(*) FROM ${PRI()}.transacoes_vendedor v WHERE v.COD_TRANSACAO = ${T}.CODIGO AND v.EMPRESA = ${T}.FILIAL)`;
const RELACOES_CFOP = () => `(SELECT COUNT(DISTINCT r.CFOP_ORIGEM, r.CFOP_DESTINO) FROM ${PRI()}.relacao_cfop_transacao r WHERE r.CODIGO_TRANSACAO = ${T}.CODIGO AND r.FILIAL = ${T}.FILIAL)`;
// CFOP relacional (finais de 3 dígitos do CFOP do documento) e grupos de serviço aceitos (sem repetidos, como a tela)
const REL = () => `${PRI()}.relacao_cfop_transacao r WHERE r.CODIGO_TRANSACAO = ${T}.CODIGO AND r.FILIAL = ${T}.FILIAL`;
const TEM_RELACAO = () => `IF(EXISTS(SELECT 1 FROM ${REL()}), 'S', 'N')`;
const GRUPOS = () => `${PRI()}.transacoes_grupos_servico g WHERE g.TRANSACAO = ${T}.CODIGO AND g.FILIAL = ${T}.FILIAL AND g.GRUPO_SERVICO > 0`;
const NOMES_GRUPOS = () => `(SELECT GROUP_CONCAT(DISTINCT TRIM(s.NOME) ORDER BY TRIM(s.NOME) SEPARATOR ', ')
	FROM ${PRI()}.transacoes_grupos_servico g JOIN ${bancoEmpresa.banco('publico')}.cad_sgru s ON s.CODIGO = g.GRUPO_SERVICO
	WHERE g.TRANSACAO = ${T}.CODIGO AND g.FILIAL = ${T}.FILIAL)`;
const nomePub = (tabela, chave, coluna, campo = 'DESCRICAO') => `(SELECT x.${campo} FROM ${bancoEmpresa.banco('publico')}.${tabela} x WHERE x.${chave} = ${T}.${coluna} LIMIT 1)`;
const TAB_PRECOS = () => nomePub('tab_precos', 'CODIGO', 'TAB_PRECOS');
const NCM = () => nomePub('class_fiscal', 'CODIGO', 'CLASS_FISCAL', 'NCM');
const PROJETO = () => nomePub('projeto', 'ID_PROJETO', 'PROJETO_ID');
const ENTRADA_DESTINO = `IF(${T}.FILIAL_DESTINO > 0, 'S', 'N')`;
// Listas do cadastro (mesmos valores e textos do formulário, utils/transacao_regras.js)
const VALORES = (coluna) => regras.POR_COLUNA[coluna].valores;
const LISTAS = ['INTEGRACAO', 'TOTAL_NF', 'CUSTO', 'MOV_SALDO', 'CONTROLE_SUCATA', 'EXIG_ISS', 'CALCULO_GUIA_GNRE'];
const casos = (coluna, mapa) => `(CASE ${T}.${coluna} ${Object.entries(mapa).map(([v, t]) => `WHEN '${v}' THEN '${t.replace(/'/g, "''")}'`).join(' ')} ELSE ${T}.${coluna} END)`;

/** Campos do filtro avançado (campos úteis do cadastro, inclusive os que não aparecem na grid). */
function campos() {
	return {
		nome: { rotulo: 'Nome', grupo: 'Identificação', tipo: 'texto', sql: `${T}.NOME` },
		natureza: { rotulo: 'Natureza da operação', grupo: 'Identificação', tipo: 'texto', sql: `${T}.NATUREZA` },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: `${T}.CODIGO` },
		filial: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'lista', sql: `${T}.FILIAL` },
		tipo: { rotulo: 'Tipo', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: `${T}.TIPO` },
		ent_sai: { rotulo: 'Entrada ou saída', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: `${T}.ENT_SAI` },
		cli_for: { rotulo: 'Cliente ou fornecedor', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: `${T}.CLI_FOR` },
		ativa: { rotulo: 'Ativa', grupo: 'Identificação', tipo: 'sn', sql: `IF(${T}.ATIVA = 'N', 'N', 'S')` },
		plano_contas: { rotulo: 'Plano de contas', grupo: 'Financeiro', tipo: 'texto', sql: `COALESCE(${nome('plano_financeiro', 'CENTRO_CUSTO')}, '')` },
		centro_custo: { rotulo: 'Centro de custo', grupo: 'Financeiro', tipo: 'texto', sql: `COALESCE(${nome('centro_custo', 'DEPART')}, '')` },
		gera_financeiro: { rotulo: 'Gera financeiro', grupo: 'Financeiro', tipo: 'sn', sql: sn('GERA_FINANCEIRO') },
		gera_credito: { rotulo: 'Gera crédito ou débito', grupo: 'Financeiro', tipo: 'lista', valorTexto: true, sql: `COALESCE(${T}.GERA_CREDITO, 'NAO_GERAR')` },
		setor: { rotulo: 'Setor de estoque', grupo: 'Estoque', tipo: 'texto', sql: `COALESCE(${nome('setores', 'SETOR')}, '')` },
		estoque: { rotulo: 'Estoque movimentado', grupo: 'Estoque', tipo: 'lista', valorTexto: true, sql: `${T}.ESTOQUE` },
		produtos: { rotulo: 'Aceita produtos', grupo: 'Uso na nota', tipo: 'sn', sql: sn('PRODUTOS') },
		servicos: { rotulo: 'Aceita serviços', grupo: 'Uso na nota', tipo: 'sn', sql: sn('SERVICOS') },
		grupo_servico: {
			rotulo: 'Grupo de serviço aceito', grupo: 'Uso na nota', tipo: 'lista', sql: `${T}.CODIGO`,
			emLista: (p) => `EXISTS (SELECT 1 FROM ${GRUPOS()} AND g.GRUPO_SERVICO IN (${p}))`,
			semValor: `NOT EXISTS (SELECT 1 FROM ${GRUPOS()})`,
			ajuda: 'Grupos de serviço que a transação aceita; "sem valor" = aceita todos os grupos.',
		},
		series: { rotulo: 'Séries', grupo: 'Uso na nota', tipo: 'texto', sql: `COALESCE(${SERIES()}, '')`, ajuda: 'Nomes das séries (até cinco) que a transação usa.' },
		tributa: { rotulo: 'Calcula tributos', grupo: 'Fiscal', tipo: 'sn', sql: sn('TRIBUT') },
		referenciar: { rotulo: 'Exige nota referenciada', grupo: 'Fiscal', tipo: 'sn', sql: sn('REFERENCIAR') },
		cfop_relacionado: {
			rotulo: 'CFOP do documento relacionado', grupo: 'Fiscal', tipo: 'lista', sql: `${T}.CODIGO`,
			emLista: (p) => `EXISTS (SELECT 1 FROM ${REL()} AND r.CFOP_DESTINO IN (${p}))`,
			semValor: `NOT EXISTS (SELECT 1 FROM ${REL()})`,
			ajuda: 'CFOP relacional (importação de XML): os 3 últimos dígitos do CFOP do documento recebido (5102 e 6102 → 102).',
		},
		tem_cfop_relacional: { rotulo: 'Tem CFOP relacional', grupo: 'Fiscal', tipo: 'sn', sql: TEM_RELACAO(), ajuda: 'A transação tem CFOPs de documento ligados às suas regras (importação de XML).' },
		cfops: { rotulo: 'Quantidade de CFOPs', grupo: 'Fiscal', tipo: 'numero', sql: QTD_CFOPS, ajuda: 'Quantas das oito regras de CFOP da transação estão preenchidas.' },
		tipo_pessoa: { rotulo: 'Tipo de pessoa', grupo: 'Fiscal', tipo: 'lista', valorTexto: true, sql: `${T}.TIPO_PESSOA` },
		transf_impostos: { rotulo: 'Transferência de impostos', grupo: 'Fiscal', tipo: 'sn', sql: sn('TRANSF_IMPOSTOS') },
		gerar_bi: { rotulo: 'Entra nos painéis (BI)', grupo: 'Outros', tipo: 'sn', sql: sn('GERAR_BI'), ajuda: 'As notas da transação contam como venda nos painéis e dashboards.' },
		faturar_automatico: { rotulo: 'Faturar automático', grupo: 'Outros', tipo: 'sn', sql: sn('FATURAR_AUTOMATICO') },
		expedicao: { rotulo: 'Expedição', grupo: 'Outros', tipo: 'sn', sql: sn('EXPEDICAO') },
		gerar_cte: { rotulo: 'Gera CT-e', grupo: 'Outros', tipo: 'sn', sql: sn('GERAR_CTE') },
		considerar_origem: { rotulo: 'Considerar os dados da nota de origem', grupo: 'Fiscal', tipo: 'sn', sql: sn('CONSIDERAR_ORIGEM') },
		referenciar_devolucao: { rotulo: 'Referenciar devolução', grupo: 'Fiscal', tipo: 'sn', sql: sn('REFERENCIAR_DEVOLUCAO') },
		creditar_tributo: { rotulo: 'Creditar tributos', grupo: 'Fiscal', tipo: 'sn', sql: sn('CREDITAR_TRIBUTO') },
		exig_iss: { rotulo: 'Exigibilidade do ISS', grupo: 'Fiscal', tipo: 'lista', valorTexto: true, sql: `${T}.EXIG_ISS` },
		calculo_guia_gnre: { rotulo: 'Calcular a guia GNRE', grupo: 'Fiscal', tipo: 'lista', valorTexto: true, sql: `COALESCE(${T}.CALCULO_GUIA_GNRE, 'ICMS')` },
		class_fiscal: { rotulo: 'Classificação fiscal (NCM)', grupo: 'Fiscal', tipo: 'texto', sql: `COALESCE(${NCM()}, '')` },
		nota_de_ajuste: { rotulo: 'Nota de ajuste', grupo: 'Fiscal', tipo: 'sn', sql: sn('NOTA_DE_AJUSTE') },
		tipo_nota_debito: {
			rotulo: 'Nota de débito', grupo: 'Fiscal', tipo: 'lista', valorTexto: true, notaDebito: true, sql: `IFNULL(${T}.TIPO_NOTA_DEBITO, 'NAO')`,
			ajuda: 'Tipo da NF-e de débito (finalidade 6) da Reforma Tributária emitida pela transação.',
		},
		tipo_nota_credito: {
			rotulo: 'Nota de crédito', grupo: 'Fiscal', tipo: 'lista', valorTexto: true, notaCredito: true, sql: `IFNULL(${T}.TIPO_NOTA_CREDITO, 'NAO')`,
			ajuda: 'Tipo da NF-e de crédito (finalidade 5) da Reforma Tributária emitida pela transação.',
		},
		transmite_sefaz: { rotulo: 'Transmitir ao SEFAZ automaticamente', grupo: 'Fiscal', tipo: 'sn', sql: sn('TRANSMITE_SEFAZ_AUTOMATICAMENTE') },
		importar_xml_nfe: { rotulo: 'Importar XML da NF-e', grupo: 'Fiscal', tipo: 'sn', sql: sn('IMPORTAR_XML_NFE') },
		total_nf: { rotulo: 'No valor das parcelas, considerar', grupo: 'Financeiro', tipo: 'lista', valorTexto: true, sql: `${T}.TOTAL_NF` },
		projeto: { rotulo: 'Projeto', grupo: 'Financeiro', tipo: 'texto', sql: `COALESCE(${PROJETO()}, '')` },
		comissao: { rotulo: 'Gera comissão', grupo: 'Comissão', tipo: 'sn', sql: sn('COMISSAO') },
		exigir_indic: { rotulo: 'Exige indicação', grupo: 'Comissão', tipo: 'sn', sql: sn('EXIGIR_INDIC') },
		integracao: { rotulo: 'Integração de contrato/pedido', grupo: 'Integração', tipo: 'lista', valorTexto: true, sql: `${T}.INTEGRACAO` },
		custo: { rotulo: 'Recálculo do custo médio', grupo: 'Custos', tipo: 'lista', valorTexto: true, sql: `${T}.CUSTO` },
		alt_ult_custo: { rotulo: 'Atualiza o último custo', grupo: 'Custos', tipo: 'sn', sql: sn('ALT_ULT_CUSTO') },
		mov_saldo: { rotulo: 'Saldo/R.M.A. do cliente/fornecedor', grupo: 'Estoque', tipo: 'lista', valorTexto: true, sql: `${T}.MOV_SALDO` },
		verif_separ_prod: { rotulo: 'Verifica a separação do produto', grupo: 'Estoque', tipo: 'sn', sql: sn('VERIF_SEPAR_PROD') },
		controle_sucata: { rotulo: 'Controle de sucata', grupo: 'Estoque', tipo: 'lista', valorTexto: true, sql: `COALESCE(${T}.CONTROLE_SUCATA, 'NAO_GERAR')` },
		gerar_lote_montagem: { rotulo: 'Gera lote de montagem', grupo: 'Estoque', tipo: 'sn', sql: sn('GERAR_LOTE_MONTAGEM') },
		tab_precos: { rotulo: 'Tabela de preços', grupo: 'Outros', tipo: 'texto', sql: `COALESCE(${TAB_PRECOS()}, '')` },
		fulfillment: { rotulo: 'Fulfillment', grupo: 'Outros', tipo: 'sn', sql: sn('FULFILLMENT') },
		entrada_destino: { rotulo: 'Gera faturamento de entrada na empresa destino', grupo: 'Outros', tipo: 'sn', sql: ENTRADA_DESTINO },
		notas: { rotulo: 'Notas fiscais com a transação', grupo: 'Uso', tipo: 'numero', sql: NOTAS() },
		pedidos: { rotulo: 'Orçamentos e pedidos com a transação', grupo: 'Uso', tipo: 'numero', sql: PEDIDOS() },
		vendedores: { rotulo: 'Colaboradores liberados', grupo: 'Uso', tipo: 'numero', sql: VENDEDORES(), ajuda: 'Quantos colaboradores têm a transação liberada (Liberação de transações).' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): codigo (código + empresa), transacao (nome +
 * natureza), tipo (selo), movimento (entrada/saída de cliente/fornecedor), ativa (selo), contagem ("Nenhum" quando zero).
 */
function colunas() {
	return {
		codigo: { rotulo: 'Empresa / cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		nome: { rotulo: 'Transação', grupo: 'Identificação', tipo: 'transacao', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
		tipo: { rotulo: 'Tipo', grupo: 'Identificação', tipo: 'tipo', padrao: true, dado: 'tipo', ordem: 'tipo' },
		movimento: { rotulo: 'Movimento', grupo: 'Identificação', tipo: 'movimento', padrao: true, dado: 'ent_sai', ordem: 'ent_sai' },
		ativa: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'ativa', padrao: true, dado: 'ativa', ordem: 'ativa' },
		empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'texto', dado: 'empresa_nome', ordem: 'filial' },
		natureza: { rotulo: 'Natureza da operação', grupo: 'Identificação', tipo: 'texto', dado: 'natureza', ordem: 'natureza' },
		plano_contas: { rotulo: 'Plano de contas', grupo: 'Financeiro', tipo: 'texto', sql: nome('plano_financeiro', 'CENTRO_CUSTO') },
		centro_custo: { rotulo: 'Centro de custo', grupo: 'Financeiro', tipo: 'texto', sql: nome('centro_custo', 'DEPART') },
		gera_financeiro: { rotulo: 'Gera financeiro', grupo: 'Financeiro', tipo: 'sn', sql: sn('GERA_FINANCEIRO') },
		setor: { rotulo: 'Setor', grupo: 'Estoque', tipo: 'texto', sql: nome('setores', 'SETOR') },
		estoque: { rotulo: 'Estoque', grupo: 'Estoque', tipo: 'texto', sql: casos('ESTOQUE', ESTOQUE) },
		series: { rotulo: 'Séries', grupo: 'Uso na nota', tipo: 'texto', sql: SERIES() },
		produtos: { rotulo: 'Produtos', grupo: 'Uso na nota', tipo: 'sn', sql: sn('PRODUTOS') },
		servicos: { rotulo: 'Serviços', grupo: 'Uso na nota', tipo: 'sn', sql: sn('SERVICOS') },
		tributa: { rotulo: 'Calcula tributos', grupo: 'Fiscal', tipo: 'sn', sql: sn('TRIBUT') },
		cfops: { rotulo: 'CFOPs', grupo: 'Fiscal', tipo: 'contagem', sql: QTD_CFOPS },
		relacoes_cfop: { rotulo: 'Relações de CFOP', grupo: 'Fiscal', tipo: 'contagem', sql: RELACOES_CFOP() },
		grupos_servico: { rotulo: 'Grupos de serviço', grupo: 'Uso na nota', tipo: 'texto', sql: NOMES_GRUPOS() },
		gerar_bi: { rotulo: 'BI', grupo: 'Outros', tipo: 'sn', sql: sn('GERAR_BI') },
		faturar_automatico: { rotulo: 'Faturar automático', grupo: 'Outros', tipo: 'sn', sql: sn('FATURAR_AUTOMATICO') },
		tipo_pessoa: { rotulo: 'Tipo de pessoa', grupo: 'Fiscal', tipo: 'texto', sql: casos('TIPO_PESSOA', TIPO_PESSOA) },
		exig_iss: { rotulo: 'Exigibilidade do ISS', grupo: 'Fiscal', tipo: 'texto', sql: casos('EXIG_ISS', VALORES('EXIG_ISS')) },
		calculo_guia_gnre: { rotulo: 'Guia GNRE', grupo: 'Fiscal', tipo: 'texto', sql: casos('CALCULO_GUIA_GNRE', VALORES('CALCULO_GUIA_GNRE')) },
		class_fiscal: { rotulo: 'NCM', grupo: 'Fiscal', tipo: 'texto', sql: NCM() },
		tipo_nota_debito: { rotulo: 'Nota de débito', grupo: 'Fiscal', tipo: 'texto', notaDebito: true, sql: `NULLIF(${casos('TIPO_NOTA_DEBITO', TIPO_NOTA_DEBITO)}, '')` },
		tipo_nota_credito: { rotulo: 'Nota de crédito', grupo: 'Fiscal', tipo: 'texto', notaCredito: true, sql: `NULLIF(${casos('TIPO_NOTA_CREDITO', TIPO_NOTA_CREDITO)}, '')` },
		gera_credito: { rotulo: 'Crédito/débito', grupo: 'Financeiro', tipo: 'texto', sql: casos('GERA_CREDITO', GERA_CREDITO) },
		total_nf: { rotulo: 'Parcelas consideram', grupo: 'Financeiro', tipo: 'texto', sql: casos('TOTAL_NF', VALORES('TOTAL_NF')) },
		projeto: { rotulo: 'Projeto', grupo: 'Financeiro', tipo: 'texto', sql: PROJETO() },
		comissao: { rotulo: 'Comissão', grupo: 'Comissão', tipo: 'sn', sql: sn('COMISSAO') },
		integracao: { rotulo: 'Integração de pedido', grupo: 'Integração', tipo: 'texto', sql: casos('INTEGRACAO', VALORES('INTEGRACAO')) },
		custo: { rotulo: 'Recálculo do custo médio', grupo: 'Custos', tipo: 'texto', sql: casos('CUSTO', VALORES('CUSTO')) },
		controle_sucata: { rotulo: 'Controle de sucata', grupo: 'Estoque', tipo: 'texto', sql: casos('CONTROLE_SUCATA', VALORES('CONTROLE_SUCATA')) },
		tab_precos: { rotulo: 'Tabela de preços', grupo: 'Outros', tipo: 'texto', sql: TAB_PRECOS() },
		entrada_destino: { rotulo: 'Entrada na empresa destino', grupo: 'Outros', tipo: 'sn', sql: ENTRADA_DESTINO },
		notas: { rotulo: 'Notas', grupo: 'Uso', tipo: 'contagem', sql: NOTAS() },
		pedidos: { rotulo: 'Orçamentos/pedidos', grupo: 'Uso', tipo: 'contagem', sql: PEDIDOS() },
		vendedores: { rotulo: 'Colaboradores liberados', grupo: 'Uso', tipo: 'contagem', sql: VENDEDORES() },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Vendas que entram nos painéis', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['V'] }, { campo: 'gerar_bi', operador: 'sim' }] } },
	{ nome: 'Sem uso em notas e pedidos', definicao: { op: 'E', itens: [{ campo: 'notas', operador: 'igual', valor: 0 }, { campo: 'pedidos', operador: 'igual', valor: 0 }] } },
	{ nome: 'Sem colaborador liberado', definicao: { op: 'E', itens: [{ campo: 'vendedores', operador: 'igual', valor: 0 }] } },
	{ nome: 'Geram financeiro', definicao: { op: 'E', itens: [{ campo: 'gera_financeiro', operador: 'sim' }] } },
];

/*
 * Todos os campos valem para quem consulta a tela; os das notas de débito e de crédito (notaDebito / notaCredito: true) só
 * aparecem quando a base já tem a coluna transacoes.TIPO_NOTA_DEBITO / TIPO_NOTA_CREDITO.
 */
async function permitido() {
	let base = { debito: null, credito: null };
	try {
		base = await require('../../services/geral/transacao_nota_debito_credito').tiposDaBase();
	} catch (erro) { /* sem a estrutura, os campos ficam de fora */ }
	return (chave, c) => !(c && c.notaDebito && !base.debito) && !(c && c.notaCredito && !base.credito);
}

/** Colunas da grid que a base atende (sem as das notas de débito e de crédito antes do script). */
async function colunasDaBase(req) {
	const ok = await permitido(req);
	return Object.fromEntries(Object.entries(colunas()).filter(([chave, c]) => ok(chave, c)));
}

/** Empresas liberadas ao usuário, com o nome pelo parâmetro EXIBIR_NOME_FILIAL (como a consulta do desktop). */
async function empresas(req) {
	const coluna = await colunaNomeEmpresa();
	const filtro = await filiais.condicao(req, 'FILIAL');
	return principal.query(`SELECT FILIAL codigo, TRIM(COALESCE(NULLIF(TRIM(${coluna}), ''), NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL)) nome,
		COALESCE(ATIVO, 'S') ativo FROM ${PRI()}.empresas WHERE 1 = 1${filtro} ORDER BY FILIAL`, { type: QueryTypes.SELECT });
}

/** { filial: nome } das empresas informadas, pelo parâmetro EXIBIR_NOME_FILIAL. */
async function nomesEmpresas(codigos) {
	const lista = [...new Set(codigos.map(Number).filter(Boolean))];
	if (!lista.length) return {};
	const coluna = await colunaNomeEmpresa();
	const linhas = await principal.query(`SELECT FILIAL codigo, TRIM(COALESCE(NULLIF(TRIM(${coluna}), ''), NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL)) nome
		FROM ${PRI()}.empresas WHERE FILIAL IN (:lista)`, { replacements: { lista }, type: QueryTypes.SELECT });
	return Object.fromEntries(linhas.map((l) => [Number(l.codigo), l.nome]));
}

/** Opções do "CFOP do documento relacionado": os finais de 3 dígitos das regras de CFOP, com a descrição da de menor código. */
async function finaisCfop() {
	const linhas = await principal.query(`SELECT TRIM(CFOP) sufixo, MIN(CODIGO) codigo FROM ${bancoEmpresa.banco('publico')}.regras_cfop
		WHERE TRIM(CFOP) REGEXP '^[0-9]{3}$' GROUP BY TRIM(CFOP) ORDER BY TRIM(CFOP)`, { type: QueryTypes.SELECT });
	if (!linhas.length) return [];
	const descricoes = await principal.query(`SELECT CODIGO codigo, DESCRICAO descricao FROM ${bancoEmpresa.banco('publico')}.regras_cfop WHERE CODIGO IN (:lista)`,
		{ replacements: { lista: linhas.map((l) => l.codigo) }, type: QueryTypes.SELECT });
	const porCodigo = Object.fromEntries(descricoes.map((d) => [Number(d.codigo), d.descricao]));
	return linhas.map((l) => ({ valor: Number(l.sufixo), texto: `x.${l.sufixo} - ${porCodigo[Number(l.codigo)] || ''}`.trim() }));
}

/** Opções do "Grupo de serviço aceito" (cad_sgru). */
async function gruposServico() {
	const linhas = await principal.query(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${bancoEmpresa.banco('publico')}.cad_sgru ORDER BY TRIM(NOME)`, { type: QueryTypes.SELECT });
	return linhas.map((l) => ({ valor: Number(l.codigo), texto: `${l.codigo} - ${l.nome}` }));
}

const doMapa = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));

/** GET /transacoes/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const lista = (await empresas(req)).map((e) => ({ valor: Number(e.codigo), texto: `${e.codigo} - ${e.nome}${e.ativo === 'N' ? ' (inativa)' : ''}` }));
		const opcoes = {
			filial: lista, cfop_relacionado: await finaisCfop(), grupo_servico: await gruposServico(), tipo: doMapa(TIPOS), ent_sai: doMapa(ENT_SAI), cli_for: doMapa(CLI_FOR), estoque: doMapa(ESTOQUE),
			gera_credito: doMapa(GERA_CREDITO), tipo_pessoa: doMapa(TIPO_PESSOA), tipo_nota_debito: doMapa({ NAO: 'Não é nota de débito', ...TIPO_NOTA_DEBITO }),
			tipo_nota_credito: doMapa({ NAO: 'Não é nota de crédito', ...TIPO_NOTA_CREDITO }),
			...Object.fromEntries(LISTAS.map((c) => [c.toLowerCase(), doMapa(VALORES(c))])),
		};
		const campos_ = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || (c.opcoes && c.opcoes.length));
		res.json({ campos: campos_, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de transações:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, colunasDaBase, permitido, catalogo, empresas, nomesEmpresas, ATALHOS, TIPOS, ENT_SAI, CLI_FOR, ESTOQUE };
