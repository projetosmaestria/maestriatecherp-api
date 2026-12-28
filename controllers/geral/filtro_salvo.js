const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtros avançados salvos das listagens do SAX Web (tabela filtro_salvo, scripts_banco/script_filtro_salvo.sql).
 * Cada filtro é do usuário que o criou; com COMPARTILHADO = 'S' aparece para todos os usuários da tela.
 * Só o dono ou um supervisor altera ou exclui. A definição é validada pelo catálogo de campos da tela.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const executar = (sql, replacements) => db_principal.query(sql, { replacements });

// Telas com filtros avançados: catálogo de campos e quem pode usar cada campo
const TELAS = {
	// Telas dos módulos instalados (saxweb-modulos), pela chave `telas` do modulo.js de cada um (utils/modulos_telas.js);
	// vêm primeiro para uma tela da API nunca ser trocada pela de um módulo
	...require('../../utils/modulos_telas').telas('filtros'),
	// Financeiro > Cartões corporativos (Cartões, Compras e Faturas)
	cartoes_corporativos: () => {
		const f = require('../financeiro/cartao_corporativo_filtros');
		return { nome: 'Cartões corporativos', campos: f.camposCartoes(), permitido: f.permitido };
	},
	cartoes_corporativos_compras: () => {
		const f = require('../financeiro/cartao_corporativo_filtros');
		return { nome: 'Compras no cartão corporativo', campos: f.camposCompras(), permitido: f.permitido };
	},
	cartoes_corporativos_faturas: () => {
		const f = require('../financeiro/cartao_corporativo_filtros');
		return { nome: 'Faturas do cartão corporativo', campos: f.camposFaturas(), permitido: f.permitido };
	},
	plug4market_pedidos: () => {
		const f = require('../integracao/plug4market_filtros');
		return { nome: 'Pedidos do MaestriaTech Marketplace', campos: f.campos(), permitido: f.permitido };
	},
	demander_pedidos: () => {
		const f = require('../integracao/demander_filtros');
		return { nome: 'Pedidos da Demander', campos: f.campos(), permitido: f.permitido };
	},
	magento2_pedidos: () => {
		const f = require('../integracao/magento2_filtros');
		return { nome: 'Pedidos do Magento 2', campos: f.campos(), permitido: f.permitido };
	},
	lojaintegrada_pedidos: () => {
		const f = require('../integracao/lojaintegrada_filtros');
		return { nome: 'Pedidos da Loja Integrada', campos: f.campos(), permitido: f.permitido };
	},
	sisecommerce_pedidos: () => {
		const f = require('../integracao/sisecommerce_filtros');
		return { nome: 'Pedidos da SIS eCommerce', campos: f.campos(), permitido: f.permitido };
	},
	tray_pedidos: () => {
		const f = require('../integracao/tray_filtros');
		return { nome: 'Pedidos da Tray', campos: f.campos(), permitido: f.permitido };
	},
	wapstore_pedidos: () => {
		const f = require('../integracao/wapstore_filtros');
		return { nome: 'Pedidos da Wapstore', campos: f.campos(), permitido: f.permitido };
	},
	commerceplus_pedidos: () => {
		const f = require('../integracao/commerceplus_filtros');
		return { nome: 'Pedidos da Commerceplus', campos: f.campos(), permitido: f.permitido };
	},
	distribuidor_pedidos: () => {
		const f = require('../integracao/distribuidor_filtros');
		return { nome: 'Pedidos da API Distribuidor', campos: f.campos(), permitido: f.permitido };
	},
	mercos_pedidos: () => {
		const f = require('../integracao/mercos_pedidos_filtros');
		return { nome: 'Pedidos da Mercos', campos: f.campos(), permitido: f.permitido };
	},
	anymarket_pedidos: () => {
		const f = require('../integracao/anymarket_filtros');
		return { nome: 'Pedidos da AnyMarket', campos: f.campos(), permitido: f.permitido };
	},
	xkeychat_envios: () => {
		const f = require('../integracao/xkeychat_filtros');
		return { nome: 'Envios do MaestriaTech Chat', campos: f.campos(), permitido: f.permitido };
	},
	pendencias_integracao: () => {
		const f = require('./pendencias_integracao_filtros');
		return { nome: 'Pendências de integração', campos: f.campos(), permitido: f.permitido };
	},
	// Vendas > Relatórios gerenciais > Vendas, custos e lucros (relatório 321): filtros e análises salvas (agrupamento,
	// colunas e opções da tela em definicao.analise, junto do filtro avançado)
	vendas_custos_lucros: () => {
		const f = require('../vendas/vendas_custos_lucros_filtros');
		return { nome: 'Vendas, custos e lucros', campos: f.campos(), permitido: f.permitido };
	},
	vendas_custos_lucros_analises: () => {
		const f = require('../vendas/vendas_custos_lucros_filtros');
		return { nome: 'Análises de vendas, custos e lucros', campos: f.campos(), permitido: f.permitido, analise: f.validarAnalise };
	},
	// Financeiro > Recebimentos > Remessas de cobrança (CNAB da cobrança registrada)
	cobranca_remessa: () => {
		const f = require('../financeiro/cobranca_remessas_filtros');
		return { nome: 'Remessas de cobrança', campos: f.campos(), permitido: f.permitido };
	},
	pagamento_remessa: () => {
		const f = require('../financeiro/pagamento_remessa_filtros');
		return { nome: 'Remessas de pagamento', campos: f.campos(), permitido: f.permitido };
	},
	colaboradores: () => {
		const f = require('../vendas/colaborador_filtros');
		return { nome: 'Colaboradores', campos: f.campos(), permitido: f.permitido };
	},
	clientes: () => {
		const f = require('./cliente_filtros');
		return { nome: 'Clientes', campos: f.campos(), permitido: f.permitido };
	},
	aniversariantes: () => {
		const f = require('./aniversariante_filtros');
		return { nome: 'Aniversariantes', campos: f.campos(), permitido: f.permitido };
	},
	fornecedores: () => {
		const f = require('../compra/fornecedor_filtros');
		return { nome: 'Fornecedores', campos: f.campos(), permitido: f.permitido };
	},
	empresas: () => {
		const f = require('../parametro/empresa_filtros');
		return { nome: 'Empresas', campos: f.campos(), permitido: f.permitido };
	},
	veiculos: () => {
		const f = require('./veiculo_filtros');
		return { nome: 'Veículos', campos: f.campos(), permitido: f.permitido };
	},
	modelos_veiculos: () => {
		const f = require('./modelo_veic_filtros');
		return { nome: 'Modelos de veículos', campos: f.campos(), permitido: f.permitido };
	},
	marcas_veiculos: () => {
		const f = require('./marca_veic_filtros');
		return { nome: 'Marcas de veículos', campos: f.campos(), permitido: f.permitido };
	},
	motoristas: () => {
		const f = require('./motorista_filtros');
		return { nome: 'Motoristas', campos: f.campos(), permitido: f.permitido };
	},
	transacoes: () => {
		const f = require('./transacoes_filtros');
		return { nome: 'Transações', campos: f.campos(), permitido: f.permitido };
	},
	parametros_api: () => {
		const f = require('../../services/geral/parametros_api/filtros');
		return { nome: 'Parâmetros da API', campos: f.campos(), permitido: f.permitido };
	},
	grupos_usuario: () => {
		const f = require('./grupo_usuario_filtros');
		return { nome: 'Grupos de usuários', campos: f.campos(), permitido: f.permitido };
	},
	departamentos: () => {
		const f = require('../compra/departamento_filtros');
		return { nome: 'Departamentos', campos: f.campos(), permitido: f.permitido };
	},
	// Parâmetros > Configurações de etiquetas (modelos)
	relatorios_personalizados: () => {
		const f = require('./relatorio_personalizado_filtros');
		return { nome: 'Meus relatórios', campos: f.campos(), permitido: f.permitido };
	},
	modelos_etiqueta: () => {
		const f = require('./etiqueta_filtros');
		return { nome: 'Configurações de etiquetas', campos: f.campos(), permitido: f.permitido };
	},
	ambientes: () => {
		const f = require('./ambiente_filtros');
		return { nome: 'Ambientes', campos: f.campos(), permitido: f.permitido };
	},
	receitas_gnre: () => {
		const f = require('./receita_gnre_filtros');
		return { nome: 'Receitas GNRe', campos: f.campos(), permitido: f.permitido };
	},
	produtos_gnre: () => {
		const f = require('./produto_gnre_filtros');
		return { nome: 'Produtos GNRe', campos: f.campos(), permitido: f.permitido };
	},
	campos_extras_gnre: () => {
		const f = require('./campo_extra_gnre_filtros');
		return { nome: 'Campos extras GNRe', campos: f.campos(), permitido: f.permitido };
	},
	detalhamentos_gnre: () => {
		const f = require('./detalhamento_gnre_filtros');
		return { nome: 'Detalhamentos GNRe', campos: f.campos(), permitido: f.permitido };
	},
	centros_distribuicao: () => {
		const f = require('./centro_distribuicao_filtros');
		return { nome: 'Centros de distribuição', campos: f.campos(), permitido: f.permitido };
	},
	regras_iss: () => {
		const f = require('./regra_iss_filtros');
		return { nome: 'Regras de ISS', campos: f.campos(), permitido: f.permitido };
	},
	regras_fcp: () => {
		const f = require('./regra_fcp_filtros');
		return { nome: 'Regras de FCP', campos: f.campos(), permitido: f.permitido };
	},
	documentos_gnre: () => {
		const f = require('./documento_gnre_filtros');
		return { nome: 'Documentos GNRe', campos: f.campos(), permitido: f.permitido };
	},
	// Compras > Cadastros > Setores de estoque
	setores_estoque: () => {
		const f = require('../compra/setor_filtros');
		return { nome: 'Setores de estoque', campos: f.campos(), permitido: f.permitido };
	},
	// Compras > Estoque > Endereços, Áreas e Setores de endereçamento
	enderecos: () => {
		const f = require('../enderecamento/enderecamento_filtros');
		return { nome: 'Endereços', campos: f.campos(), permitido: f.permitido };
	},
	areas_enderecamento: () => {
		const f = require('../enderecamento/enderecamento_area_filtros');
		return { nome: 'Áreas de endereçamento', campos: f.campos(), permitido: f.permitido };
	},
	setores_enderecamento: () => {
		const f = require('../enderecamento/enderecamento_setor_filtros');
		return { nome: 'Setores de endereçamento', campos: f.campos(), permitido: f.permitido };
	},
	// Cadastros > Classificações fiscais (NCM)
	classificacoes_fiscais: () => {
		const f = require('./class_fiscal_filtros');
		return { nome: 'Classificações fiscais', campos: f.campos(), permitido: f.permitido };
	},
	tabela_cest: () => {
		const f = require('./tabela_cest_filtros');
		return { nome: 'Tabela CEST', campos: f.campos(), permitido: f.permitido };
	},
	tabela_anp: () => {
		const f = require('./tabela_anp_filtros');
		return { nome: 'Tabela ANP', campos: f.campos(), permitido: f.permitido };
	},
	tipos_servico: () => {
		const f = require('./tipo_servico_filtros');
		return { nome: 'Tipos de serviços', campos: f.campos(), permitido: f.permitido };
	},
	mdfe: () => {
		const f = require('../vendas/mdfe_filtros');
		return { nome: 'Consulta de MDF-e', campos: f.campos(), permitido: f.permitido };
	},
	dre_modelos: () => {
		const f = require('../financeiro/dre_modelo_filtros');
		return { nome: 'Modelos de DRE', campos: f.campos(), permitido: f.permitido };
	},
	dre_variaveis: () => {
		const f = require('../financeiro/dre_variavel_filtros');
		return { nome: 'Variáveis de DRE', campos: f.campos(), permitido: f.permitido };
	},
	// Vendas > Utilitários > Pesagem (Balança)
	pesagem: () => {
		const f = require('../../services/vendas/pesagem/catalogo');
		return { nome: 'Pesagem (Balança)', campos: f.campos(), permitido: f.permitido };
	},
	caixas_carrinhos: () => {
		const f = require('../vendas/caixa_carrinho_filtros');
		return { nome: 'Caixas / carrinhos', campos: f.campos(), permitido: f.permitido };
	},
	caixas_padronizadas: () => {
		const f = require('../vendas/caixa_padrao_filtros');
		return { nome: 'Caixas padronizadas', campos: f.campos(), permitido: f.permitido };
	},
	composicao_despesas: () => {
		const f = require('../vendas/composicao_despesa_filtros');
		return { nome: 'Composição de outras despesas', campos: f.campos(), permitido: f.permitido };
	},
	seguradoras: () => {
		const f = require('../vendas/seguradora_filtros');
		return { nome: 'Seguradoras', campos: f.campos(), permitido: f.permitido };
	},
	status: () => {
		const f = require('../vendas/status_filtros');
		return { nome: 'Status', campos: f.campos(), permitido: f.permitido };
	},
	// CRM > Cadastros do CRM > Mídias do CRM
	crm_midias: () => {
		const f = require('../crm/cadastros_filtros').midia;
		return { nome: 'Mídias do CRM', campos: f.campos(), permitido: f.permitido };
	},
	// CRM > Cadastros do CRM > Campanhas do CRM
	crm_campanhas: () => {
		const f = require('../crm/cadastros_filtros').campanha;
		return { nome: 'Campanhas do CRM', campos: f.campos(), permitido: f.permitido };
	},
	// CRM > Cadastros do CRM > Eventos do CRM
	crm_eventos: () => {
		const f = require('../crm/cadastros_filtros').evento;
		return { nome: 'Eventos do CRM', campos: f.campos(), permitido: f.permitido };
	},
	// CRM > Cadastros > Estratégias
	crm_estrategias: () => {
		const f = require('../crm/estrategia_filtros').estrategia;
		return { nome: 'Estratégias do CRM', campos: f.campos(), permitido: f.permitido };
	},
	// CRM > Leads
	crm_leads: () => {
		const f = require('../crm/lead_filtros');
		return { nome: 'Leads do CRM', campos: f.campos(), permitido: f.permitido };
	},
	// CRM > Histórico de leads
	crm_leads_historico: () => {
		const f = require('../crm/lead_historico_filtros');
		return { nome: 'Histórico de leads do CRM', campos: f.campos(), permitido: f.permitido };
	},
	// CRM > Oportunidades
	crm_oportunidades: () => {
		const f = require('../crm/oportunidade_filtros');
		return { nome: 'Oportunidades do CRM', campos: f.campos(), permitido: f.permitido };
	},
	// CRM > Configurações > Status de oportunidades
	crm_status_oportunidades: () => {
		const f = require('../crm/estrategia_filtros').status_oportunidade;
		return { nome: 'Status de oportunidades', campos: f.campos(), permitido: f.permitido };
	},
	tipos_pedido: () => {
		const f = require('../vendas/tipo_pedido_filtros');
		return { nome: 'Tipos de pedido', campos: f.campos(), permitido: f.permitido };
	},
	series: () => {
		const f = require('../vendas/serie_filtros');
		return { nome: 'Séries', campos: f.campos(), permitido: f.permitido };
	},
	garantias: () => {
		const f = require('./garantia_filtros');
		return { nome: 'Garantias', campos: f.campos(), permitido: f.permitido };
	},
	tipos_administracao: () => {
		const f = require('../imobiliaria/tipo_administracao_filtros');
		return { nome: 'Tipos de administração', campos: f.campos(), permitido: f.permitido };
	},
	plano_contabil: () => {
		const f = require('../contabil/plano_contabil_filtros');
		return { nome: 'Plano contábil', campos: f.campos(), permitido: f.permitido };
	},
	plano_contabil_receita: () => {
		const f = require('../contabil/plano_contabil_receita_filtros');
		return { nome: 'Plano contábil Receita Federal', campos: f.campos(), permitido: f.permitido };
	},
	competencias_contabeis: () => {
		const f = require('../contabil/competencia_filtros');
		return { nome: 'Competências contábeis', campos: f.campos(), permitido: f.permitido };
	},
	lotes_contabeis: () => {
		const f = require('../contabil/lote_filtros');
		return { nome: 'Lotes de lançamentos contábeis', campos: f.campos(), permitido: f.permitido };
	},
	lancamentos_contabeis: () => {
		const f = require('../contabil/lancamento_filtros');
		return { nome: 'Lançamentos contábeis', campos: f.campos(), permitido: f.permitido };
	},
	historicos_contabeis: () => {
		const f = require('../contabil/historico_filtros');
		return { nome: 'Históricos contábeis', campos: f.campos(), permitido: f.permitido };
	},
	contabil_inventario: () => {
		const f = require('../contabil/inventario_filtros');
		return { nome: 'Inventários', campos: f.campos(), permitido: f.permitido };
	},
	contabil_correcao_inventario: () => {
		const f = require('../contabil/correcao_inventario_filtros');
		return { nome: 'Correção inventário SPED', campos: f.campos(), permitido: f.permitido };
	},
	contabil_estoque_sped: () => {
		const f = require('../contabil/estoque_sped_filtros');
		return { nome: 'Estoque do bloco K', campos: f.campos(), permitido: f.permitido };
	},
	contabil_icms_rs: () => {
		const f = require('../contabil/icms_rs_filtros');
		return { nome: 'Importação e antecipação (RS)', campos: f.campos(), permitido: f.permitido };
	},
	contabil_ressarcimento_st: () => {
		const f = require('../contabil/ressarcimento_st_filtros');
		return { nome: 'Ressarcimento de ST', campos: f.campos(), permitido: f.permitido };
	},
	// Contábil e Escrita > Exportação > Cordilheira
	contabil_cordilheira: () => {
		const f = require('../contabil/cordilheira_filtros');
		return { nome: 'Exportação para o Cordilheira', campos: f.campos(), permitido: f.permitido };
	},
	// Contábil e Escrita > Escrita fiscal > Apurações > Faturamento detalhado
	contabil_faturamento_detalhado: () => {
		const f = require('../contabil/faturamento_detalhado_filtros');
		return { nome: 'Faturamento detalhado', campos: f.campos(), permitido: f.permitido };
	},
	contabil_ciap: () => {
		const f = require('../contabil/ciap_filtros');
		return { nome: 'CIAP', campos: f.campos(), permitido: f.permitido };
	},
	contabil_espelho_fiscal: () => {
		const f = require('../contabil/espelho_fiscal_filtros');
		return { nome: 'Espelho fiscal', campos: f.campos(), permitido: f.permitido };
	},
	contabil_sped_fiscal: () => {
		const f = require('../contabil/sped_fiscal_filtros');
		return { nome: 'Gerar SPED Fiscal', campos: f.campos(), permitido: f.permitido };
	},
	contabil_sped_contribuicoes: () => {
		const f = require('../contabil/sped_contribuicoes_filtros');
		return { nome: 'Gerar SPED PIS/COFINS', campos: f.campos(), permitido: f.permitido };
	},
	contabil_sped_contribuicoes_lancamentos: () => {
		const f = require('../contabil/sped_contribuicoes_lancamentos_filtros');
		return { nome: 'Lançamentos do SPED PIS/COFINS', campos: f.campos(), permitido: f.permitido };
	},
	contador_guia: () => {
		const f = require('../contabil/contador_guia_filtros');
		return { nome: 'Guias e impostos', campos: f.campos(), permitido: f.permitido };
	},
	contador_pendencia: () => {
		const f = require('../contabil/contador_pendencia_filtros');
		return { nome: 'Pendências com o contador', campos: f.campos(), permitido: f.permitido };
	},
	contador_documento: () => {
		const f = require('../contabil/contador_documento_filtros');
		return { nome: 'Documentos com o contador', campos: f.campos(), permitido: f.permitido };
	},
	contabil_sped_estoque_abertura: () => {
		const f = require('../contabil/sped_estoque_abertura_filtros');
		return { nome: 'Estoque de abertura da CBS', campos: f.campos(), permitido: f.permitido };
	},
	contabil_sped_creditos: () => {
		const f = require('../contabil/sped_creditos_filtros');
		return { nome: 'Créditos de ICMS, ICMS ST e IPI do SPED', campos: f.campos(), permitido: f.permitido };
	},
	contabil_sped_beneficio: () => {
		const f = require('../contabil/sped_beneficio_filtros');
		return { nome: 'Indicadores de benefício do SPED', campos: f.campos(), permitido: f.permitido };
	},
	ramos_atividade: () => {
		const f = require('../imobiliaria/ramo_filtros');
		return { nome: 'Ramos de atividade', campos: f.campos(), permitido: f.permitido };
	},
	especialidades: () => {
		const f = require('../editora/especialidade_filtros');
		return { nome: 'Especialidades', campos: f.campos(), permitido: f.permitido };
	},
	tabelas_irpf: () => {
		const f = require('../imobiliaria/tabela_irpf_filtros');
		return { nome: 'Tabela do imposto de renda', campos: f.campos(), permitido: f.permitido };
	},
	tabelas_reducao: () => {
		const f = require('../imobiliaria/tabela_reducao_filtros');
		return { nome: 'Tabela de isenção e redução do IR', campos: f.campos(), permitido: f.permitido };
	},
	imoveis: () => {
		const f = require('../imobiliaria/imovel_filtros');
		return { nome: 'Imóveis', campos: f.campos(), permitido: f.permitido };
	},
	contratos_adm: () => {
		const f = require('../imobiliaria/contrato_adm_filtros');
		return { nome: 'Contratos de administração', campos: f.campos(), permitido: f.permitido };
	},
	extras_contrato_adm: () => {
		const f = require('../imobiliaria/contrato_adm_extra_filtros');
		return { nome: 'Lançamentos extras do proprietário', campos: f.campos(), permitido: f.permitido };
	},
	locacoes_shopping: () => {
		const f = require('../imobiliaria/shp_locacao_filtros');
		return { nome: 'Locações do Shopping', campos: f.campos(), permitido: f.permitido };
	},
	extras_shopping: () => {
		const f = require('../imobiliaria/shp_extra_filtros');
		return { nome: 'Extras do Shopping', campos: f.campos(), permitido: f.permitido };
	},
	ordens_shopping: () => {
		const f = require('../imobiliaria/shp_ordem_fatur_filtros');
		return { nome: 'Ordens de faturamento do Shopping', campos: f.campos(), permitido: f.permitido };
	},
	chamadas_capital: () => {
		const f = require('../imobiliaria/shp_chamada_capital_filtros');
		return { nome: 'Ordens de chamada de capital', campos: f.campos(), permitido: f.permitido };
	},
	historico_boxes: () => {
		const f = require('../imobiliaria/box_historico_filtros');
		return { nome: 'Histórico de boxes', campos: f.campos(), permitido: f.permitido };
	},
	extras_locacao: () => {
		const f = require('../imobiliaria/locacao_extra_filtros');
		return { nome: 'Lançamentos extras da locação', campos: f.campos(), permitido: f.permitido };
	},
	faturamento_loja: () => {
		const f = require('../imobiliaria/locacao_faturloja_filtros');
		return { nome: 'Faturamento de loja', campos: f.campos(), permitido: f.permitido };
	},
	historico_locacao: () => {
		const f = require('../imobiliaria/locacao_historico_filtros');
		return { nome: 'Histórico de locações', campos: f.campos(), permitido: f.permitido };
	},
	ordens_locacao: () => {
		const f = require('../imobiliaria/ordem_locacao_filtros');
		return { nome: 'Ordens de faturamento de aluguel', campos: f.campos(), permitido: f.permitido };
	},
	ordens_repasse: () => {
		const f = require('../imobiliaria/ordem_repasse_filtros');
		return { nome: 'Ordens de faturamento de repasse', campos: f.campos(), permitido: f.permitido };
	},
	recibos_proprietario: () => {
		const f = require('../imobiliaria/recibo_proprietario_filtros');
		return { nome: 'Recibos do proprietário', campos: f.campos(), permitido: f.permitido };
	},
	repasse_personalizado: () => {
		const f = require('../imobiliaria/repasse_personalizado_filtros');
		return { nome: 'Repasse personalizado', campos: f.campos(), permitido: f.permitido };
	},
	recebimentos_imovel: () => {
		const f = require('../imobiliaria/recebimento_imovel_filtros');
		return { nome: 'Recebimentos por imóvel', campos: f.campos(), permitido: f.permitido };
	},
	movimento_aluguel: () => {
		const f = require('../imobiliaria/movimento_aluguel_filtros');
		return { nome: 'Movimento de aluguel por período', campos: f.campos(), permitido: f.permitido };
	},
	consulta_dimob: () => {
		const f = require('../imobiliaria/dimob_filtros');
		return { nome: 'Consulta Dimob', campos: f.campos(), permitido: f.permitido };
	},
	imposto_renda: () => {
		const f = require('../imobiliaria/imposto_renda_filtros');
		return { nome: 'Consulta imposto de renda', campos: f.campos(), permitido: f.permitido };
	},
	locacoes: () => {
		const f = require('../imobiliaria/locacao_filtros');
		return { nome: 'Contratos de locação', campos: f.campos(), permitido: f.permitido };
	},
	locacoes_vencidas: () => {
		const f = require('../imobiliaria/locacao_filtros');
		return { nome: 'Contratos de locação vencidos', campos: f.campos(), permitido: f.permitido };
	},
	reajuste_aluguel: () => {
		const f = require('../imobiliaria/reajuste_aluguel_filtros');
		return { nome: 'Reajuste anual de aluguel', campos: f.campos(), permitido: f.permitido };
	},
	grupos_servicos: () => {
		const f = require('../compra/grupo_servico_filtros');
		return { nome: 'Grupos de serviços', campos: f.campos(), permitido: f.permitido };
	},
	camex: () => {
		const f = require('./camex_filtros');
		return { nome: 'Tabela Camex', campos: f.campos(), permitido: f.permitido };
	},
	tabelas_preco: () => {
		const f = require('../compra/tabela_preco_filtros');
		return { nome: 'Tabelas de preços', campos: f.campos(), permitido: f.permitido };
	},
	roteiros_producao: () => {
		const f = require('../ppcp/roteiro_filtros');
		return { nome: 'Roteiros de produção', campos: f.campos(), permitido: f.permitido };
	},
	orcamentos_compra: () => {
		const f = require('../compra/orcamento_compra_filtros');
		return { nome: 'Orçamentos de compra', campos: f.campos(), permitido: f.permitido };
	},
	pedidos_compra: () => {
		const f = require('../compra/orcamento_compra_filtros');
		return { nome: 'Pedidos de compra', campos: f.campos(), permitido: f.permitido };
	},
	cotacoes_compra: () => {
		const f = require('../compra/cotacao_compra_filtros');
		return { nome: 'Cotações de compra', campos: f.campos(), permitido: f.permitido };
	},
	solicitacoes_compra: () => {
		const f = require('../compra/solicitacao_compra_filtros');
		return { nome: 'Solicitações de compra', campos: f.campos(), permitido: async () => () => true };
	},
	// Compras > Necessidade de compra: filtro aplicado em memória (campos com valor(), utils/filtro_avancado_memoria.js)
	necessidade_compra: () => {
		const f = require('../compra/necessidade_compra_filtros');
		return { nome: 'Necessidade de compra', campos: f.campos(), permitido: f.permitido };
	},
	// Montagem > Necessidades de montagem: também em memória
	necessidade_montagem: () => {
		const f = require('../compra/necessidade_montagem_filtros');
		return { nome: 'Necessidades de montagem', campos: f.campos(), permitido: f.permitido };
	},
	// Vendas > Relatórios gerenciais > Resumo de faturamentos (relatório 342)
	resumo_faturamentos: () => {
		const f = require('../vendas/resumo_faturamentos_filtros');
		return { nome: 'Resumo de faturamentos', campos: f.campos(), permitido: f.permitido };
	},
	// Vendas > Produtos pendentes: filtro aplicado em memória (campos com valor(), utils/filtro_avancado_memoria.js)
	produtos_pendentes: () => {
		const f = require('../vendas/produtos_pendentes_filtros');
		return { nome: 'Produtos pendentes', campos: f.campos(), permitido: f.permitido };
	},
	// Compras > Estoque > Planilha do estoque geral: filtro aplicado em memória (campos com valor(), utils/filtro_avancado_memoria.js)
	planilha_estoque: () => {
		const f = require('../compra/planilha_estoque_filtros');
		return { nome: 'Planilha do estoque geral', campos: f.campos(), permitido: f.permitido };
	},
	// Vendas > Produtos sem movimentação: filtro aplicado em memória (campos com valor(), utils/filtro_avancado_memoria.js)
	produtos_sem_movimento: () => {
		const f = require('../vendas/produtos_sem_movimento_filtros');
		return { nome: 'Produtos sem movimentação', campos: f.campos(), permitido: f.permitido };
	},
	// Financeiro > Relatórios gerenciais > Relatório de recebimentos (relatório 375)
	relatorio_recebimentos: () => {
		const f = require('../financeiro/relatorio_recebimentos_filtros');
		return { nome: 'Relatório de recebimentos', campos: f.campos(), permitido: f.permitido };
	},
	// Financeiro > Relatórios gerenciais > Relatório de pagamentos (relatório 386)
	relatorio_pagamentos: () => {
		const f = require('../financeiro/relatorio_pagamentos_filtros');
		return { nome: 'Relatório de pagamentos', campos: f.campos(), permitido: f.permitido };
	},
	// Financeiro > Relatórios gerenciais > Relatório de rateios
	relatorio_rateios: () => {
		const f = require('../financeiro/relatorio_rateios_filtros');
		return { nome: 'Relatório de rateios', campos: f.campos(), permitido: f.permitido };
	},
	contas_receber: () => {
		const f = require('../financeiro/contas_receber_filtros');
		return { nome: 'Contas a receber', campos: f.campos(), permitido: f.permitido };
	},
	cobranca: () => {
		const f = require('../financeiro/cobranca_filtros');
		return { nome: 'Cobranças', campos: f.campos(), permitido: f.permitido };
	},
	conciliacao_extrato: () => {
		const f = require('../financeiro/conciliacao_bancaria_filtros');
		return { nome: 'Conciliação bancária: extrato', campos: f.camposExtrato(), permitido: f.permitido };
	},
	conciliacao_lancamentos: () => {
		const f = require('../financeiro/conciliacao_bancaria_filtros');
		return { nome: 'Conciliação bancária: lançamentos', campos: f.camposLancamentos(), permitido: f.permitido };
	},
	contas_pagar: () => {
		const f = require('../financeiro/contas_pagar_filtros');
		return { nome: 'Pagamentos', campos: f.campos(), permitido: f.permitido };
	},
	faturamentos: () => {
		const f = require('../financeiro/faturamento_filtros');
		return { nome: 'Faturamentos', campos: f.campos(), permitido: f.permitido };
	},
	contas_movimento: () => {
		const f = require('../financeiro/contas_movimento_filtros');
		return { nome: 'Contas movimento', campos: f.campos(), permitido: f.permitido };
	},
	formas_pagamento: () => {
		const f = require('../financeiro/forma_pagamento_filtros');
		return { nome: 'Formas de pagamento', campos: f.campos(), permitido: f.permitido };
	},
	tipos_recebimento: () => {
		const f = require('../financeiro/tipo_recebimento_filtros');
		return { nome: 'Tipos de pagamento/recebimento', campos: f.campos(), permitido: f.permitido };
	},
	planos_financeiros: () => {
		const f = require('../financeiro/plano_financeiro_filtros');
		return { nome: 'Plano financeiro', campos: f.campos(), permitido: f.permitido };
	},
	// Vendas > Ocorrências de entrega (arquivo OCOREN)
	ocorrencias_entrega: () => {
		const f = require('../vendas/ocorrencia_entrega_filtros');
		return { nome: 'Ocorrências de entrega', campos: f.campos(), permitido: f.permitido };
	},
	separacao_ocorrencias: () => {
		const f = require('../vendas/separacao_ocorrencia_filtros');
		return { nome: 'Ocorrências da separação', campos: f.campos(), permitido: f.permitido };
	},
	// Vendas > Relatórios gerenciais > Pedidos por produto (as duas visões usam o mesmo filtro)
	pedidos_produto: () => {
		const f = require('../vendas/pedidos_produto_filtros');
		return { nome: 'Pedidos por produto', campos: f.campos(), permitido: f.permitido };
	},
	// Vendas > Relatórios gerenciais > Produtos locados (as três visões usam o mesmo filtro)
	produtos_locados: () => {
		const f = require('../vendas/produtos_locados_filtros');
		return { nome: 'Produtos locados', campos: f.campos(), permitido: f.permitido };
	},
	centros_custo: () => {
		const f = require('../financeiro/centro_custo_filtros');
		return { nome: 'Centros de custo', campos: f.campos(), permitido: f.permitido };
	},
	projetos: () => {
		const f = require('./projeto_filtros');
		return { nome: 'Projetos', campos: f.campos(), permitido: f.permitido };
	},
	resumo_projetos: () => {
		const f = require('./projeto_carteira_filtros');
		return { nome: 'Resumo dos projetos', campos: f.campos(), permitido: f.permitido };
	},
	projeto_atividades: () => {
		const f = require('./projeto_atividade_filtros');
		return { nome: 'Atividades do projeto', campos: f.campos(), permitido: f.permitido };
	},
	projeto_tarefas: () => {
		const f = require('./projeto_tarefa_filtros');
		return { nome: 'Tarefas de projeto', campos: f.campos(), permitido: f.permitido };
	},
	projeto_apontamentos: () => {
		const f = require('./projeto_apontamento_filtros');
		return { nome: 'Apontamento de horas', campos: f.campos(), permitido: f.permitido };
	},
	colaborador_custo_hora: () => {
		const f = require('./colaborador_custo_hora_filtros');
		return { nome: 'Custo/hora da equipe', campos: f.campos(), permitido: f.permitido };
	},
	colaborador_jornada: () => {
		const f = require('./colaborador_jornada_filtros');
		return { nome: 'Capacidade da equipe', campos: f.campos(), permitido: f.permitido };
	},
	avaliacao_fornecedor: () => {
		const f = require('../compra/avaliacao_fornecedor_filtros');
		return { nome: 'Avaliação de fornecedores', campos: f.campos(), permitido: f.permitido };
	},
	fornecedor_ocorrencia: () => {
		const f = require('../compra/fornecedor_ocorrencia_filtros');
		return { nome: 'Ocorrências de fornecedor', campos: f.campos(), permitido: f.permitido };
	},
	lotes_series: () => {
		const f = require('../compra/lote_serie_filtros');
		return { nome: 'Lotes e séries', campos: f.campos(), permitido: f.permitido };
	},
	acertos_estoque: () => {
		const f = require('../compra/acerto_estoque_filtros');
		return { nome: 'Acertos de estoque', campos: f.campos(), permitido: f.permitido };
	},
	acertos_mpt: () => {
		const f = require('../compra/acerto_mpt_filtros');
		return { nome: 'Acertos MPT', campos: f.campos(), permitido: f.permitido };
	},
	// Compra e Estoque > Estoque > Balanços
	balancos: () => {
		const f = require('../compra/balanco_filtros');
		return { nome: 'Balanços', campos: f.campos(), permitido: f.permitido };
	},
	corretor_estoque: () => {
		const f = require('../compra/corretor_estoque_filtros');
		return { nome: 'Corretor de estoque', campos: f.campos(), permitido: f.permitido };
	},
	// Compras > Estoque > Movimentação de estoque: posição por produto e movimentações
	estoque_posicao: () => {
		const f = require('../compra/movimentacao_estoque_filtros');
		return { nome: 'Movimentação de estoque: posição por produto', campos: f.camposPosicao, permitido: f.permitido };
	},
	estoque_movimentos: () => {
		const f = require('../compra/movimentacao_estoque_filtros');
		return { nome: 'Movimentação de estoque: movimentações', campos: f.camposMovimentos, permitido: f.permitido };
	},
	transferencias_setores: () => {
		const f = require('../compra/transferencia_setores_filtros');
		return { nome: 'Transferências entre setores', campos: f.campos(), permitido: f.permitido };
	},
	lotes_montagem: () => {
		const f = require('../compra/lote_montagem_filtros');
		return { nome: 'Lotes de montagem', campos: f.campos(), permitido: f.permitido };
	},
	requisicoes: () => {
		const f = require('../compra/requisicoes_filtros');
		return { nome: 'Requisições', campos: f.campos(), permitido: f.permitido };
	},
	vendas_comissoes: () => {
		const f = require('../vendas/comissao_gerenciador_filtros');
		return { nome: 'Gerenciador de comissões', campos: f.campos(), permitido: f.permitido };
	},
	creditos_clientes: () => {
		const f = require('../financeiro/credito_cliente_filtros');
		return { nome: 'Créditos de clientes', campos: f.campos(), permitido: f.permitido };
	},
	creditos_fornecedores: () => {
		const f = require('../financeiro/credito_fornecedor_filtros');
		return { nome: 'Créditos de fornecedores', campos: f.campos(), permitido: f.permitido };
	},
	cotacoes_sucata: () => {
		const f = require('../financeiro/cotacao_sucata_filtros');
		return { nome: 'Cotações de sucata', campos: f.campos(), permitido: f.permitido };
	},
	despesas_viagem: () => {
		const f = require('../financeiro/despesa_viagem_filtros');
		return { nome: 'Despesas de viagem', campos: f.campos(), permitido: f.permitido };
	},
	indices_financeiros: () => {
		const f = require('../financeiro/indice_financeiro_filtros');
		return { nome: 'Índices financeiros', campos: f.campos(), permitido: f.permitido };
	},
	feriados: () => {
		const f = require('../financeiro/feriado_filtros');
		return { nome: 'Feriados', campos: f.campos(), permitido: f.permitido };
	},
	modelos_documentos: () => {
		const f = require('./documento_modelo_filtros');
		return { nome: 'Modelos de documentos', campos: f.campos(), permitido: f.permitido };
	},
	modelos_carta_cobranca: () => {
		const f = require('../financeiro/modelo_carta_filtros');
		return { nome: 'Modelos de carta de cobrança', campos: f.campos(), permitido: f.permitido };
	},
	bandeiras_cartao: () => {
		const f = require('../financeiro/cartao_bandeira_filtros');
		return { nome: 'Redes e bandeiras de cartão', campos: f.campos(), permitido: f.permitido };
	},
	// Financeiro > Gestão de pessoal > Holerites
	holerites: () => ({ nome: 'Holerites', campos: require('../../services/financeiro/holerite/catalogo').campos(), permitido: async () => () => true }),
	descontos_duplicatas: () => {
		const f = require('../financeiro/desconto_duplicata_filtros');
		return { nome: 'Descontos de duplicatas', campos: f.campos(), permitido: f.permitido };
	},
	links_pagamento: () => {
		const f = require('../financeiro/link_pagamento_filtros');
		return { nome: 'Links de pagamento', campos: f.campos(), permitido: f.permitido };
	},
	cheques_emitidos: () => {
		const c = require('../../services/financeiro/cheque_emitido/catalogo');
		return { nome: 'Cheques emitidos', campos: c.campos(), permitido: async () => () => true };
	},
	cheques_recebidos: () => {
		const c = require('../../services/financeiro/cheque_recebido/catalogo');
		return { nome: 'Cheques recebidos', campos: c.campos(), permitido: async () => () => true };
	},
	depositos_cheques: () => {
		const c = require('../../services/financeiro/deposito_cheque/catalogo');
		return { nome: 'Depósitos de cheques', campos: c.campos(), permitido: async () => () => true };
	},
	cenarios: () => {
		const c = require('../../services/financeiro/cenario/catalogo');
		return { nome: 'Cenários', campos: c.campos(), permitido: c.permitido };
	},
	descontos_cheques: () => {
		const c = require('../../services/financeiro/desconto_cheque/catalogo');
		return { nome: 'Descontos de cheques', campos: c.campos(), permitido: async () => () => true };
	},
	cartoes_recebidos: () => {
		const c = require('../../services/financeiro/cartoes_recebidos/catalogo');
		return { nome: 'Cartões recebidos', campos: c.campos(), permitido: async () => () => true };
	},
	padronizados: () => {
		const c = require('../../services/vendas/padronizado/catalogo');
		return { nome: 'Padronizados', campos: c.campos(), permitido: async () => () => true };
	},
	regras_comissao: () => {
		const c = require('../../services/vendas/regra_comissao/catalogo');
		return { nome: 'Regras de comissão', campos: c.campos(), permitido: async () => () => true };
	},
	// Editora > Cadastro
	editora_tipos_periodico: () => {
		const s = require('../../services/editora/tipo_periodico');
		return { nome: 'Tipos de periódico', campos: s.campos(), permitido: async () => () => true };
	},
	editora_periodicidades: () => {
		const s = require('../../services/editora/periodicidade');
		return { nome: 'Periodicidades', campos: s.campos(), permitido: async () => () => true };
	},
	editora_periodicos: () => {
		const s = require('../../services/editora/periodico');
		return { nome: 'Periódicos', campos: s.campos(), permitido: async () => () => true };
	},
	editora_midias: () => {
		const s = require('../../services/editora/midia');
		return { nome: 'Mídias', campos: s.campos(), permitido: async () => () => true };
	},
	editora_contratos: () => {
		const s = require('../../services/editora/contratos/lista');
		return { nome: 'Contratos da Editora', campos: s.campos(), permitido: async () => () => true };
	},
	editora_apuracoes: () => {
		const s = require('../../services/editora/direitos_autorais/apuracao');
		return { nome: 'Apurações de direitos autorais', campos: s.campos(), permitido: async () => () => true };
	},
	editora_comissoes: () => {
		const s = require('../../services/editora/direitos_autorais/comissao');
		return { nome: 'Comissões de direitos autorais', campos: s.campos(), permitido: async () => () => true };
	},
	caracteristicas: () => {
		const c = require('../../services/vendas/caracteristica/catalogo');
		return { nome: 'Características de produtos', campos: c.campos(), permitido: async () => () => true };
	},
	// Vendas > Documentos fiscais recebidos (MD-e)
	documentos_recebidos: () => {
		const c = require('../../services/fiscal/dfe/catalogo');
		return { nome: 'Documentos fiscais recebidos', campos: c.campos(), permitido: async () => () => true };
	},
	// Contábil e Escrita > Relatórios gerenciais > Créditos de CBS/IBS
	creditos_ibscbs: () => {
		const c = require('../../services/fiscal/credito_ibscbs/catalogo');
		return { nome: 'Créditos de CBS/IBS', campos: c.campos('CBS'), permitido: async () => () => true };
	},
	// Contábil e Escrita > Relatórios gerenciais > Débitos de CBS
	debitos_cbs: () => {
		const c = require('../../services/fiscal/debito_cbs/catalogo');
		return { nome: 'Débitos de CBS', campos: c.campos(), permitido: async () => () => true };
	},
	// Contábil e Escrita > Relatórios gerenciais > Pagamentos de CBS
	pagamento_cbs: () => {
		const c = require('../../services/fiscal/pagamento_cbs/catalogo');
		return { nome: 'Pagamentos de CBS', campos: c.campos(), permitido: async () => () => true };
	},
	classificacao_produto: () => {
		const c = require('../../services/vendas/classificacao_produto/catalogo');
		return { nome: 'Classificação de produtos', campos: c.campos(), permitido: async () => () => true };
	},
	// Vendas > Controle de Sucata (os nomes dos bancos só entram no SQL, que a gravação do filtro não usa)
	controle_sucata: () => {
		const c = require('../../services/vendas/controle_sucata/catalogo');
		return { nome: 'Controle de Sucata', campos: c.campos({ PRI: 'PRI', PUB: 'PUB', FIN: 'FIN' }), permitido: async () => () => true };
	},
	// Vendas: comissão marketplace, conta corrente do vendedor e acerto ambulante (os nomes dos bancos só entram no SQL)
	tipo_lancamento_comissao: () => {
		const c = require('../../services/vendas/tipo_lancamento_comissao/catalogo');
		return { nome: 'Tipos de Lançamento de Comissão Marketplace', campos: c.campos({ PRI: 'PRI' }), permitido: async () => () => true };
	},
	regra_comissao_marketplace: () => {
		const c = require('../../services/vendas/regra_comissao_marketplace/catalogo');
		return { nome: 'Regras Comissão Marketplace', campos: c.campos({ PRI: 'PRI', PUB: 'PUB' }), permitido: async () => () => true };
	},
	gestao_comissao_marketplace: () => {
		const c = require('../../services/vendas/gestao_comissao_marketplace/catalogo');
		return { nome: 'Gerenciador de Comissão Marketplace', campos: c.campos(), permitido: async () => () => true };
	},
	conta_corrente_vendedor: () => {
		const c = require('../../services/vendas/conta_corrente_vendedor/catalogo');
		return { nome: 'Conta Corrente do Vendedor', campos: c.campos({ PRI: 'PRI', PUB: 'PUB' }), permitido: async () => () => true };
	},
	acerto_ambulante: () => {
		const c = require('../../services/vendas/acerto_ambulante/catalogo');
		return { nome: 'Acerto de Venda Ambulante', campos: c.campos({ PRI: 'PRI', PUB: 'PUB' }), permitido: async () => () => true };
	},
	// Vendas > Notas de débito de antecipações (os nomes dos bancos só entram no SQL)
	nota_debito_antecipacao: () => {
		const c = require('../../services/vendas/nota_debito_antecipacao/catalogo');
		return { nome: 'Notas de débito de antecipações', campos: c.campos({ PRI: 'PRI', PUB: 'PUB', FIN: 'FIN' }), permitido: c.permitido };
	},
	localidades: () => {
		const c = require('../../services/vendas/localidade/catalogo');
		return { nome: 'Localidades', campos: c.campos(), permitido: async () => () => true };
	},
	tipos_os: () => {
		const c = require('../../services/vendas/tipo_os_cadastro/catalogo');
		return { nome: 'Tipos de OS', campos: c.campos(), permitido: async () => () => true };
	},
	etiquetas_produto: () => {
		const c = require('../../services/vendas/etiqueta_produto/catalogo');
		return { nome: 'Etiquetas do produto', campos: c.campos(), permitido: async () => () => true };
	},
	modelos_produto: () => {
		const c = require('../../services/vendas/modelo_produto/catalogo');
		return { nome: 'Modelos de produto', campos: c.campos(), permitido: async () => () => true };
	},
	servicos: () => {
		const c = require('../../services/vendas/servico_cadastro/catalogo');
		return { nome: 'Serviços', campos: c.campos(), permitido: async () => () => true };
	},
	padronizados_servicos: () => {
		const c = require('../../services/vendas/padronizado/catalogo');
		return { nome: 'Serviços padronizados', campos: c.campos('S'), permitido: async () => () => true };
	},
	regras_desconto: () => {
		const c = require('../../services/vendas/regra_desconto/catalogo');
		return { nome: 'Regras de desconto', campos: c.campos(), permitido: async () => () => true };
	},
	regras_ipi: () => {
		const c = require('../../services/geral/regra_ipi/catalogo');
		return { nome: 'Regras de IPI e II', campos: c.campos(), permitido: async () => () => true };
	},
	regras_cofins: () => {
		const c = require('../../services/geral/regra_cofins/catalogo');
		return { nome: 'Regras de Cofins, PIS/Pasep e CSLL', campos: c.campos(), permitido: async () => () => true };
	},
	regras_icms: () => {
		const c = require('../../services/geral/regra_icms/catalogo');
		return { nome: 'Regras de ICMS', campos: c.campos(), permitido: async () => () => true };
	},
	regras_ibscbs: () => {
		const c = require('../../services/geral/regra_ibscbs/catalogo');
		return { nome: 'Regras de IBS e CBS', campos: c.campos(), permitido: async () => () => true };
	},
	regras_cfop: () => {
		const c = require('../../services/geral/regra_cfop/catalogo');
		return { nome: 'Regras de CFOP', campos: c.campos(), permitido: async () => () => true };
	},
	regras_contribprev: () => {
		const c = require('../../services/geral/regra_contribprev/catalogo');
		return { nome: 'Regras de contribuição previdenciária', campos: c.campos(), permitido: async () => () => true };
	},
	regras_icms_cte: () => {
		const c = require('../../services/geral/regra_icms_cte/catalogo');
		return { nome: 'Regras de ICMS do CT-e', campos: c.campos(), permitido: async () => () => true };
	},
	regras_pis_cofins_cte: () => {
		const c = require('../../services/geral/regra_pis_cofins_cte/catalogo');
		return { nome: 'Regras de PIS/COFINS do CT-e', campos: c.campos(), permitido: async () => () => true };
	},
	itens_lista_servico: () => {
		const c = require('../../services/geral/item_lista_servico/catalogo');
		return { nome: 'Itens da lista de serviços', campos: c.campos(), permitido: async () => () => true };
	},
	itens_servico_nbs: () => {
		const c = require('../../services/geral/item_servico_nbs/catalogo');
		return { nome: 'Itens da NBS', campos: c.campos(), permitido: async () => () => true };
	},
	lotes_pedido: () => {
		const c = require('../../services/vendas/lote_pedido/catalogo');
		return { nome: 'Lotes de pedidos', campos: c.campos(), permitido: c.permitido };
	},
	ordens_faturamento: () => {
		const c = require('../../services/vendas/ordem_faturamento/catalogo');
		return { nome: 'Ordens de faturamento', campos: c.campos(), permitido: async () => () => true };
	},
	faturamentos_impressao_lote: () => {
		const c = require('../../services/vendas/impressao_faturamento/catalogo');
		return { nome: 'Impressão de faturamentos em lote', campos: c.campos(), permitido: async () => () => true };
	},
	pedidos_impressao_lote: () => {
		const c = require('../../services/vendas/impressao_pedido_lote/catalogo');
		return { nome: 'Impressão de pedidos em lote', campos: c.campos(), permitido: async () => () => true };
	},
	mapas_carga: () => {
		const c = require('../../services/vendas/mapa_carga/catalogo');
		return { nome: 'Mapas de carga', campos: c.campos(), permitido: async () => () => true };
	},
	expedicoes: () => {
		const c = require('../../services/vendas/expedicoes/catalogo');
		return { nome: 'Expedições', campos: c.campos(), permitido: async () => () => true };
	},
	planilhas_emplacamento: () => {
		const c = require('../../services/geral/tagliari_planilha/catalogo');
		return { nome: 'Planilhas de emplacamento', campos: c.campos(), permitido: async () => () => true };
	},
	tipos_veiculo: () => {
		const c = require('../../services/geral/tipo_veiculo/catalogo');
		return { nome: 'Tipos de veículo', campos: c.campos(), permitido: async () => () => true };
	},
	excecoes_bloqueio: () => {
		const c = require('../../services/vendas/excecao_bloqueio/catalogo');
		return { nome: 'Exceções de bloqueio de vendas', campos: c.campos(), permitido: async () => () => true };
	},
	metas_vendas: () => {
		const c = require('../../services/vendas/meta_venda/catalogo');
		return { nome: 'Metas de vendas', campos: c.campos(), permitido: async () => () => true };
	},
	bancos: () => {
		const f = require('../financeiro/banco_filtros');
		return { nome: 'Bancos', campos: f.campos(), permitido: f.permitido };
	},
	caixa_balcao: () => {
		const f = require('../financeiro/caixa_balcao_filtros');
		return { nome: 'Resumo de caixa/balcão', campos: f.campos(), permitido: f.permitido };
	},
	produtos: () => {
		const f = require('../compra/produto_filtros');
		return { nome: 'Produtos', campos: f.camposCompletos, permitido: f.permissaoDosCampos };
	},
	// Cadastros > Produtos > Grades
	grades: () => {
		const f = require('./grade_filtros');
		return { nome: 'Grades', campos: () => f.camposCompletos(), permitido: f.permitido };
	},
	// Cadastros > Produtos > Características de grade
	caracteristicas_grade: () => {
		const f = require('./carac_grade_filtros');
		return { nome: 'Características de grade', campos: f.campos(), permitido: f.permitido };
	},
	// Cadastros > Produtos > Marcas
	marcas_produtos: () => {
		const f = require('./marca_filtros');
		return { nome: 'Marcas de produtos', campos: f.campos(), permitido: f.permitido };
	},
	// Cadastros > Produtos > Grupos
	grupos_produtos: () => {
		const f = require('./grupo_filtros');
		return { nome: 'Grupos de produtos', campos: f.campos(), permitido: f.permitido };
	},
	// Cadastros > Produtos > Subgrupos
	subgrupos_produtos: () => {
		const f = require('./subgrupo_filtros');
		return { nome: 'Subgrupos de produtos', campos: f.campos(), permitido: f.permitido };
	},
	// Cadastros > Produtos > Categorias
	categorias_produtos: () => {
		const f = require('./categoria_filtros');
		return { nome: 'Categorias de produtos', campos: f.campos(), permitido: f.permitido };
	},
	// Cadastros > Produtos > Unidades de medida
	unidades_medida: () => {
		const f = require('../compra/unidade_medida_filtros');
		return { nome: 'Unidades de medida', campos: f.campos(), permitido: f.permitido };
	},
	atividades: () => {
		const f = require('../parametro/atividade_filtros');
		return { nome: 'Atividades e profissões', campos: f.campos(), permitido: f.permitido };
	},
	// Parâmetros e Configurações > Eventos de impressão de usuário
	eventos_impressao: () => {
		const f = require('../parametro/eventos_impressao_filtros');
		return { nome: 'Eventos de impressão de usuário', campos: f.campos(), permitido: f.permitido };
	},
	// Venda e Faturamento > Gestão de Vendas > Configuração de Email (modelos de e-mail)
	gestao_vendas_modelos: () => {
		const f = require('../../services/vendas/gestao_vendas/modelos_email_filtros');
		return { nome: 'Modelos de e-mail', campos: f.campos(), permitido: f.permitido };
	},
	// Parâmetros e Configurações > Assistentes conectados
	assistentes: () => {
		const f = require('../parametro/assistentes_filtros');
		return { nome: 'Assistentes conectados', campos: f.campos(), permitido: f.permitido };
	},
	// Parâmetros e Configurações > Tabela IBPT
	ibpt: () => {
		const f = require('../parametro/ibpt_filtros');
		return { nome: 'Tabela IBPT', campos: f.campos(), permitido: f.permitido };
	},
	// Parâmetros e Configurações > Eventos de custos e preços
	eventos_custos: () => {
		const f = require('../parametro/eventos_custos_filtros');
		return { nome: 'Eventos de custos e preços', campos: f.campos(), permitido: f.permitido };
	},
	// Parâmetros e Configurações > Novidades
	novidades: () => {
		const f = require('../parametro/novidade_filtros');
		return { nome: 'Novidades', campos: f.campos(), permitido: f.permitido };
	},
	niveis_margem: () => {
		const f = require('../compra/nivel_filtros');
		return { nome: 'Níveis de margem', campos: f.campos(), permitido: f.permitido };
	},
	margens_adicionais: () => {
		const f = require('../compra/margem_adicional_filtros');
		return { nome: 'Margens adicionais', campos: f.campos(), permitido: f.permitido };
	},
	redes_grupos: () => {
		const f = require('./rede_grupo_filtros');
		return { nome: 'Redes e grupos', campos: f.campos(), permitido: f.permitido };
	},
	regioes: () => {
		const f = require('./regiao_filtros');
		return { nome: 'Regiões', campos: f.campos(), permitido: f.permitido };
	},
	subregioes: () => {
		const f = require('./subregiao_filtros');
		return { nome: 'Sub-regiões', campos: f.campos(), permitido: f.permitido };
	},
	previsao_carregamento: () => {
		const f = require('../ppcp/previsao_carregamento_filtros');
		return { nome: 'Previsão de carregamento', campos: f.campos(), permitido: f.permitido };
	},
	retrabalhos: () => {
		const f = require('../ppcp/retrabalho_filtros');
		return { nome: 'Retrabalhos', campos: f.campos(), permitido: f.permitido };
	},
	ordens_producao: () => {
		const f = require('../ppcp/ordens_producao_filtros');
		return { nome: 'Ordens de produção', campos: f.campos(), permitido: f.permitido };
	},
	// PPCP > Operações/Apontamentos (GET /operacoes/painel/lista)
	ppcp_operacoes: () => {
		const f = require('../ppcp/operacao_filtros');
		return { nome: 'Operações/Apontamentos', campos: f.campos(), permitido: f.permitido };
	},
	...Object.fromEntries(Object.entries({ vendas_pedidos: 'Pedidos de venda', vendas_orcamentos: 'Orçamentos de venda', vendas_os: 'Ordens de serviço', vendas_contratos: 'Contratos de venda', vendas_controle_pedidos: 'Controle de pedidos' })
		.map(([chave, nome]) => [chave, () => {
			const f = require('../vendas/pedido_venda_filtros');
			return { nome, campos: f.campos(f.TELAS_GRID[chave]), permitido: f.permitido };
		}])),
	// PPCP > Cadastros auxiliares: ppcp_celulas, ppcp_maquinas, ppcp_recursos, ppcp_ferramentas, ppcp_conjuntos, ppcp_motivos_perda, ppcp_operadores
	...require('../ppcp/cadastros').telasFiltroSalvo(),
	// Pedagogia > Cursos: pedagogia_cursos, pedagogia_pacotes, pedagogia_sub_pacotes
	...require('../pedagogia/cadastros').telasFiltroSalvo(),
};

const LOG = { tabela: 'filtro_salvo', entidade: 'Filtro salvo', rotulos: { nome: 'Nome', compartilhado: 'Para todos', definicao: 'Condições', tela: 'Tela' } };

function agora() {
	const d = new Date();
	const p2 = (n) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
}

async function ehSupervisor(req) {
	if (helper.ehSupervisor(req.supervisor)) return true;
	const [u] = await consultar(`SELECT SUPERVISOR s FROM ${P()}_publico.cad_vend WHERE CODIGO = :codigo`, { codigo: Number(req.userId) || 0 });
	return !!(u && helper.ehSupervisor(u.s));
}

function lerDefinicao(texto) {
	try { return JSON.parse(texto); } catch (e) { return { op: 'E', itens: [] }; }
}

/** Resumo das condições para o log ("3 condições, 1 grupo"). */
function resumo(def) {
	let condicoes = 0;
	let grupos = 0;
	const contar = (g) => (g.itens || []).forEach((i) => { if (Array.isArray(i.itens)) { grupos++; contar(i); } else condicoes++; });
	contar(def || {});
	return `${condicoes} ${condicoes === 1 ? 'condição' : 'condições'}${grupos ? `, ${grupos} ${grupos === 1 ? 'grupo' : 'grupos'}` : ''}`;
}

/** GET /filtro_salvo?tela=produtos — os meus e os compartilhados. */
module.exports.index = async function (req, res) {
	try {
		const tela = String(req.query.tela || '');
		if (!TELAS[tela]) return res.status(422).json({ message: 'Tela sem filtros avançados.' });
		const usuario = Number(req.userId) || 0;
		const supervisor = await ehSupervisor(req);
		const linhas = await consultar(`
			SELECT f.ID id, f.NOME nome, f.DEFINICAO definicao, f.COMPARTILHADO compartilhado, f.USUARIO_ID usuario_id,
			       COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO) usuario_nome, DATE_FORMAT(f.DATA_ALTERACAO, '%Y-%m-%d %H:%i') data_alteracao
			  FROM ${P()}_principal.filtro_salvo f
			  LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = f.USUARIO_ID
			 WHERE f.TELA = :tela AND (f.USUARIO_ID = :usuario OR f.COMPARTILHADO = 'S')
			 ORDER BY f.USUARIO_ID = :usuario DESC, f.NOME`, { tela, usuario });
		res.json({
			data: linhas.map((l) => ({
				...l, definicao: lerDefinicao(l.definicao), meu: Number(l.usuario_id) === usuario,
				pode_alterar: Number(l.usuario_id) === usuario || supervisor,
			})),
		});
	} catch (erro) {
		console.error('Erro ao listar filtros salvos:', erro);
		res.status(500).json({ message: 'Erro ao listar os filtros salvos.' });
	}
};

/** Valida nome, tela e condições; devolve { erros } ou os dados prontos para gravar. */
async function validar(req, atual = null) {
	const b = req.body || {};
	const tela = atual ? atual.tela : String(b.tela || '');
	const erros = [];
	if (!TELAS[tela]) return { erros: ['Tela sem filtros avançados.'] };
	const nome = String(b.nome ?? (atual ? atual.nome : '')).trim();
	if (!nome) erros.push('Informe o nome do filtro.');
	if (nome.length > 80) erros.push('O nome deve ter até 80 caracteres.');
	const compartilhado = (b.compartilhado ?? (atual ? atual.compartilhado : 'N')) === 'S' || b.compartilhado === true ? 'S' : 'N';

	const def = b.definicao !== undefined ? b.definicao : (atual ? atual.definicao : null);
	let definicao = null;
	try {
		const t = TELAS[tela]();
		const campos = typeof t.campos === 'function' ? await t.campos() : t.campos;
		const { condicoes } = compilar(def, campos, { permitido: await t.permitido(req), aceitarPerguntas: true });
		definicao = typeof def === 'string' ? JSON.parse(def) : def;
		// Telas de "análises salvas" (t.analise) guardam a configuração da tela em definicao.analise, com ou sem condições
		if (t.analise) erros.push(...t.analise(definicao));
		else if (!condicoes) erros.push('Inclua ao menos uma condição.');
	} catch (erro) {
		if (erro instanceof ErroFiltro) erros.push(erro.message); else throw erro;
	}

	// Nome único por usuário e tela (sem diferenciar maiúsculas de minúsculas)
	if (nome) {
		const [repetido] = await consultar(`
			SELECT ID FROM ${P()}_principal.filtro_salvo
			 WHERE TELA = :tela AND USUARIO_ID = :usuario AND LOWER(NOME) = LOWER(:nome) AND ID <> :id`,
		{ tela, usuario: atual ? Number(atual.usuario_id) : Number(req.userId) || 0, nome, id: atual ? atual.id : 0 });
		if (repetido) erros.push(`Já existe um filtro chamado "${nome}". Escolha outro nome.`);
	}
	return { erros, dados: { tela, nome, compartilhado, definicao } };
}

async function lerFiltro(id) {
	const [f] = await consultar(`
		SELECT ID id, TELA tela, NOME nome, DEFINICAO definicao, COMPARTILHADO compartilhado, USUARIO_ID usuario_id
		  FROM ${P()}_principal.filtro_salvo WHERE ID = :id`, { id });
	if (f) f.definicao = lerDefinicao(f.definicao);
	return f || null;
}

const paraLog = (f) => ({ nome: f.nome, compartilhado: f.compartilhado === 'S' ? 'Sim' : 'Não', definicao: resumo(f.definicao) });

/** POST /filtro_salvo { tela, nome, definicao, compartilhado } */
module.exports.create = async function (req, res) {
	try {
		const { erros, dados } = await validar(req);
		if (erros.length) return res.status(422).json({ message: erros.join('<br>'), erros });
		const quando = agora();
		const [id] = await db_principal.query(`
			INSERT INTO ${P()}_principal.filtro_salvo (TELA, NOME, DEFINICAO, COMPARTILHADO, USUARIO_ID, DATA_CADASTRO, DATA_ALTERACAO)
			VALUES (:tela, :nome, :definicao, :compartilhado, :usuario, :quando, :quando)`,
		{ replacements: { ...dados, definicao: JSON.stringify(dados.definicao), usuario: Number(req.userId) || 0, quando }, type: QueryTypes.INSERT });
		await auditoria.registrar(req, { ...LOG, registroId: id, acao: 'I', depois: paraLog(dados), descricao: `${dados.nome} (${TELAS[dados.tela]().nome})` });
		res.json({ message: `Filtro "${dados.nome}" salvo.`, id });
	} catch (erro) {
		console.error('Erro ao salvar filtro:', erro);
		res.status(500).json({ message: 'Erro ao salvar o filtro. Nada foi gravado.' });
	}
};

/** PUT /filtro_salvo/:id — só o dono ou um supervisor. */
module.exports.update = async function (req, res) {
	try {
		const atual = await lerFiltro(Number(req.params.id) || 0);
		if (!atual || (Number(atual.usuario_id) !== Number(req.userId) && atual.compartilhado !== 'S')) return res.status(404).json({ message: 'Filtro não encontrado.' });
		if (Number(atual.usuario_id) !== Number(req.userId) && !(await ehSupervisor(req))) {
			return res.status(403).json({ message: 'Só quem criou o filtro (ou um supervisor) pode alterá-lo. Use "Salvar como novo" para ter uma cópia sua.' });
		}
		const { erros, dados } = await validar(req, atual);
		if (erros.length) return res.status(422).json({ message: erros.join('<br>'), erros });
		await executar(`
			UPDATE ${P()}_principal.filtro_salvo SET NOME = :nome, DEFINICAO = :definicao, COMPARTILHADO = :compartilhado, DATA_ALTERACAO = :quando
			 WHERE ID = :id`, { ...dados, definicao: JSON.stringify(dados.definicao), quando: agora(), id: atual.id });
		await auditoria.registrar(req, { ...LOG, registroId: atual.id, acao: 'A', antes: paraLog(atual), depois: paraLog(dados), descricao: dados.nome });
		res.json({ message: `Filtro "${dados.nome}" atualizado.`, id: atual.id });
	} catch (erro) {
		console.error('Erro ao alterar filtro:', erro);
		res.status(500).json({ message: 'Erro ao alterar o filtro. Nada foi gravado.' });
	}
};

/** DELETE /filtro_salvo/:id — só o dono ou um supervisor. */
module.exports.delete = async function (req, res) {
	try {
		const atual = await lerFiltro(Number(req.params.id) || 0);
		if (!atual || (Number(atual.usuario_id) !== Number(req.userId) && atual.compartilhado !== 'S')) return res.status(404).json({ message: 'Filtro não encontrado.' });
		if (Number(atual.usuario_id) !== Number(req.userId) && !(await ehSupervisor(req))) {
			return res.status(403).json({ message: 'Só quem criou o filtro (ou um supervisor) pode excluí-lo.' });
		}
		await executar(`DELETE FROM ${P()}_principal.filtro_salvo WHERE ID = :id`, { id: atual.id });
		await auditoria.registrar(req, { ...LOG, registroId: atual.id, acao: 'E', antes: paraLog(atual), descricao: atual.nome });
		res.json({ message: `Filtro "${atual.nome}" excluído.` });
	} catch (erro) {
		console.error('Erro ao excluir filtro:', erro);
		res.status(500).json({ message: 'Erro ao excluir o filtro.' });
	}
};
