const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const colunasGrid = require('../../utils/colunas_grid');

/*
 * Colunas que cada usuário escolhe exibir nas grids de listagem do SAX Web. Gravadas na tabela do desktop
 * configuracao_grid_usuario (banco público), com FORMULARIO = 'SAXWEB:<tela>' e COMPONENTE = 'grid', e a lista de
 * colunas em JSON em CONFIGURACAO — o desktop só lê os próprios formulários, então não há conflito.
 * Sem registro (ou igual ao padrão) vale o padrão do catálogo da tela; "Restaurar padrão" apaga o registro.
 */

const consultar = (sql, replacements) => publico.query(sql, { replacements, type: QueryTypes.SELECT });
const executar = (sql, replacements) => publico.query(sql, { replacements });

// Telas com colunas configuráveis: catálogo de colunas e quem pode ver cada uma
const TELAS = {
	// Telas dos módulos instalados (saxweb-modulos), pela chave `telas` do modulo.js de cada um (utils/modulos_telas.js);
	// vêm primeiro para uma tela da API nunca ser trocada pela de um módulo
	...require('../../utils/modulos_telas').telas('grid'),
	// Financeiro > Cartões corporativos (Cartões, Compras e Faturas)
	cartoes_corporativos: () => {
		const f = require('../financeiro/cartao_corporativo_filtros');
		return { colunas: f.colunasCartoes(), permitido: f.permitido };
	},
	cartoes_corporativos_compras: () => {
		const f = require('../financeiro/cartao_corporativo_filtros');
		return { colunas: f.colunasCompras(), permitido: f.permitido };
	},
	cartoes_corporativos_faturas: () => {
		const f = require('../financeiro/cartao_corporativo_filtros');
		return { colunas: f.colunasFaturas(), permitido: f.permitido };
	},
	// Parâmetros e Configurações > Integrações > Xkey Marketplace > Pedidos
	plug4market_pedidos: () => {
		const f = require('../integracao/plug4market_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Parâmetros e Configurações > Integrações > Demander > Pedidos da Demander
	demander_pedidos: () => {
		const f = require('../integracao/demander_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Parâmetros e Configurações > Integrações > Magento 2 > Pedidos importados
	magento2_pedidos: () => {
		const f = require('../integracao/magento2_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Parâmetros e Configurações > Integrações > Loja Integrada > Pedidos da loja
	lojaintegrada_pedidos: () => {
		const f = require('../integracao/lojaintegrada_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Parâmetros e Configurações > Integrações > SIS eCommerce > Pedidos da loja
	sisecommerce_pedidos: () => {
		const f = require('../integracao/sisecommerce_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	tray_pedidos: () => {
		const f = require('../integracao/tray_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	wapstore_pedidos: () => {
		const f = require('../integracao/wapstore_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	commerceplus_pedidos: () => {
		const f = require('../integracao/commerceplus_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	distribuidor_pedidos: () => {
		const f = require('../integracao/distribuidor_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Parâmetros e Configurações > Integrações > Mercos > Pedidos da Mercos
	mercos_pedidos: () => {
		const f = require('../integracao/mercos_pedidos_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Parâmetros e Configurações > Integrações > AnyMarket > Pedidos importados
	anymarket_pedidos: () => {
		const f = require('../integracao/anymarket_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Parâmetros e Configurações > Integrações > Envios do XKEYchat
	xkeychat_envios: () => {
		const f = require('../integracao/xkeychat_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Parâmetros e Configurações > Pendências de integração
	pendencias_integracao: () => {
		const f = require('./pendencias_integracao_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Vendas > Relatórios gerenciais > Resumo de faturamentos (relatório 342)
	resumo_faturamentos: () => {
		const f = require('../vendas/resumo_faturamentos_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Vendas > Relatórios gerenciais > Vendas, custos e lucros (relatório 321)
	vendas_custos_lucros: () => {
		const f = require('../vendas/vendas_custos_lucros_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Financeiro > Recebimentos > Remessas de cobrança (CNAB da cobrança registrada)
	cobranca_remessa: () => {
		const f = require('../financeiro/cobranca_remessas_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	pagamento_remessa: () => {
		const f = require('../financeiro/pagamento_remessa_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	colaboradores: () => {
		const f = require('../vendas/colaborador_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	clientes: () => {
		const f = require('./cliente_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Vendas > Gestão de Vendas > Dashboard: a carteira do vendedor
	gestao_vendas_carteira: () => {
		const f = require('../../services/vendas/gestao_vendas/dashboard_colunas');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Clientes > Aniversariantes: a coluna "Última compra" aparece para todos (sem a 477.02 mostra o cadeado)
	aniversariantes: () => {
		const f = require('./aniversariante_filtros');
		return { colunas: f.colunas(), permitido: async () => () => true };
	},
	// Clientes > Alterações dinâmicas (passo 1, escolha dos clientes)
	clientes_alteracao: () => {
		const f = require('./cliente_alteracao');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	fornecedores: () => {
		const f = require('../compra/fornecedor_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	empresas: () => {
		const f = require('../parametro/empresa_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	veiculos: () => {
		const f = require('./veiculo_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	modelos_veiculos: () => {
		const f = require('./modelo_veic_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	marcas_veiculos: () => {
		const f = require('./marca_veic_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Cadastros > Veículos > Motoristas
	motoristas: () => {
		const f = require('./motorista_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Cadastros > Transações
	transacoes: () => {
		const f = require('./transacoes_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Parâmetros > Parâmetros da API
	parametros_api: () => {
		const f = require('../../services/geral/parametros_api/filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Cadastros > Colaboradores > Grupos de usuários
	grupos_usuario: () => {
		const f = require('./grupo_usuario_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Compras > Cadastros > Departamentos
	departamentos: () => {
		const f = require('../compra/departamento_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Parâmetros > Configurações de etiquetas (modelos)
	relatorios_personalizados: () => {
		const f = require('./relatorio_personalizado_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	modelos_etiqueta: () => {
		const f = require('./etiqueta_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Vendas > Cadastros > Ambientes
	ambientes: () => {
		const f = require('./ambiente_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Tributações > Receitas GNRe
	receitas_gnre: () => {
		const f = require('./receita_gnre_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Tributações > Produtos GNRe
	produtos_gnre: () => {
		const f = require('./produto_gnre_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Tributações > Campos extras GNRe
	campos_extras_gnre: () => {
		const f = require('./campo_extra_gnre_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Tributações > Detalhamentos GNRe
	detalhamentos_gnre: () => {
		const f = require('./detalhamento_gnre_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Cadastros > Centros de distribuição
	centros_distribuicao: () => {
		const f = require('./centro_distribuicao_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Tributações > Regras de ISS
	regras_iss: () => {
		const f = require('./regra_iss_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Tributações > Regras de FCP
	regras_fcp: () => {
		const f = require('./regra_fcp_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Tributações > Documentos GNRe
	documentos_gnre: () => {
		const f = require('./documento_gnre_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Tributações > Tabela CEST
	// Compras > Cadastros > Setores de estoque
	setores_estoque: () => {
		const f = require('../compra/setor_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Compras > Estoque > Endereços, Áreas e Setores de endereçamento
	enderecos: () => {
		const f = require('../enderecamento/enderecamento_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	areas_enderecamento: () => {
		const f = require('../enderecamento/enderecamento_area_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	setores_enderecamento: () => {
		const f = require('../enderecamento/enderecamento_setor_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Cadastros > Classificações fiscais (NCM)
	classificacoes_fiscais: () => {
		const f = require('./class_fiscal_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	tabela_cest: () => {
		const f = require('./tabela_cest_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Tributações > Tabela ANP
	tabela_anp: () => {
		const f = require('./tabela_anp_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Serviços > Tipos de serviços
	tipos_servico: () => {
		const f = require('./tipo_servico_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Faturamento > Consulta de MDF-e
	mdfe: () => {
		const f = require('../vendas/mdfe_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Financeiro > Modelos de DRE
	dre_modelos: () => {
		const f = require('../financeiro/dre_modelo_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Financeiro > Variáveis de DRE
	dre_variaveis: () => {
		const f = require('../financeiro/dre_variavel_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Vendas > Utilitários > Pesagem (Balança)
	pesagem: () => {
		const f = require('../../services/vendas/pesagem/catalogo');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Vendas > Cadastros > Caixas / carrinhos
	caixas_carrinhos: () => {
		const f = require('../vendas/caixa_carrinho_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Vendas > Cadastros > Caixas padronizadas
	caixas_padronizadas: () => {
		const f = require('../vendas/caixa_padrao_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Vendas > Cadastros > Composição de outras despesas acessórias
	composicao_despesas: () => {
		const f = require('../vendas/composicao_despesa_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Cadastros > Seguradoras
	seguradoras: () => {
		const f = require('../vendas/seguradora_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Vendas > Cadastros > Status
	status: () => {
		const f = require('../vendas/status_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// CRM > Cadastros do CRM > Mídias
	crm_midias: () => {
		const f = require('../crm/cadastros_filtros').midia;
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// CRM > Cadastros do CRM > Campanhas
	crm_campanhas: () => {
		const f = require('../crm/cadastros_filtros').campanha;
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// CRM > Cadastros do CRM > Eventos
	crm_eventos: () => {
		const f = require('../crm/cadastros_filtros').evento;
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// CRM > Cadastros > Estratégias
	crm_estrategias: () => {
		const f = require('../crm/estrategia_filtros').estrategia;
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// CRM > Leads
	crm_leads: () => {
		const f = require('../crm/lead_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// CRM > Histórico de leads
	crm_leads_historico: () => {
		const f = require('../crm/lead_historico_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// CRM > Oportunidades
	crm_oportunidades: () => {
		const f = require('../crm/oportunidade_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// CRM > Configurações > Status de oportunidades
	crm_status_oportunidades: () => {
		const f = require('../crm/estrategia_filtros').status_oportunidade;
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Vendas > Cadastros > Tipos de pedido
	tipos_pedido: () => {
		const f = require('../vendas/tipo_pedido_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Cadastros > Séries
	series: () => {
		const f = require('../vendas/serie_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Vendas > Cadastros > Produtos > Garantias
	garantias: () => {
		const f = require('./garantia_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Imobiliária > Cadastros > Tipos de administração
	tipos_administracao: () => {
		const f = require('../imobiliaria/tipo_administracao_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Contábil e Escrita > Plano contábil
	plano_contabil: () => {
		const f = require('../contabil/plano_contabil_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Contábil e Escrita > Plano contábil Receita Federal
	plano_contabil_receita: () => {
		const f = require('../contabil/plano_contabil_receita_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Contábil > Competências
	competencias_contabeis: () => {
		const f = require('../contabil/competencia_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Contábil > Lote de lançamentos
	lotes_contabeis: () => {
		const f = require('../contabil/lote_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Contábil > Lançamentos contábeis
	lancamentos_contabeis: () => {
		const f = require('../contabil/lancamento_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Contábil > Histórico contábil
	historicos_contabeis: () => {
		const f = require('../contabil/historico_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Contábil > Inventário > Inventários
	contabil_inventario: () => {
		const f = require('../contabil/inventario_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Contábil > Inventário > Correção inventário SPED
	contabil_correcao_inventario: () => {
		const f = require('../contabil/correcao_inventario_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Contábil e Escrita > Escrita fiscal > SPED > Estoque do bloco K
	contabil_estoque_sped: () => {
		const f = require('../contabil/estoque_sped_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	contabil_icms_rs: () => {
		const f = require('../contabil/icms_rs_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Contábil e Escrita > Escrita fiscal > SPED > Ressarcimento de ST
	contabil_ressarcimento_st: () => {
		const f = require('../contabil/ressarcimento_st_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Contábil e Escrita > Exportação > Cordilheira
	contabil_cordilheira: () => {
		const f = require('../contabil/cordilheira_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Contábil e Escrita > Escrita fiscal > Apurações > Faturamento detalhado
	contabil_faturamento_detalhado: () => {
		const f = require('../contabil/faturamento_detalhado_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Contábil e Escrita > Escrita fiscal > SPED > CIAP
	contabil_ciap: () => {
		const f = require('../contabil/ciap_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Contábil e Escrita > Escrita fiscal > Espelho fiscal
	contabil_espelho_fiscal: () => {
		const f = require('../contabil/espelho_fiscal_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Contábil e Escrita > Escrita fiscal > SPED > Gerar SPED Fiscal
	contabil_sped_fiscal: () => {
		const f = require('../contabil/sped_fiscal_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Contábil e Escrita > Escrita fiscal > SPED > Gerar SPED PIS/COFINS
	contabil_sped_contribuicoes: () => {
		const f = require('../contabil/sped_contribuicoes_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	contabil_sped_contribuicoes_lancamentos: () => {
		const f = require('../contabil/sped_contribuicoes_lancamentos_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	contador_guia: () => {
		const f = require('../contabil/contador_guia_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	contador_pendencia: () => {
		const f = require('../contabil/contador_pendencia_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	contador_documento: () => {
		const f = require('../contabil/contador_documento_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	contabil_sped_estoque_abertura: () => {
		const f = require('../contabil/sped_estoque_abertura_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Contábil e Escrita > Escrita fiscal > SPED > Créditos de ICMS, ICMS ST e IPI
	contabil_sped_creditos: () => {
		const f = require('../contabil/sped_creditos_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Contábil e Escrita > Escrita fiscal > SPED > Indicadores de benefício
	contabil_sped_beneficio: () => {
		const f = require('../contabil/sped_beneficio_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Imobiliária > Cadastros > Ramos de atividade
	ramos_atividade: () => {
		const f = require('../imobiliaria/ramo_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Editora > Cadastro > Especialidades
	especialidades: () => {
		const f = require('../editora/especialidade_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Imobiliária > Cadastros > Tabela do imposto de renda - pessoa física
	tabelas_irpf: () => {
		const f = require('../imobiliaria/tabela_irpf_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Imobiliária > Cadastros > Tabela de isenção e redução do IR
	tabelas_reducao: () => {
		const f = require('../imobiliaria/tabela_reducao_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Imobiliária > Cadastros > Imóveis (colunas de shopping só com o módulo)
	imoveis: () => {
		const f = require('../imobiliaria/imovel_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Imobiliária > Contratos de administração
	contratos_adm: () => {
		const f = require('../imobiliaria/contrato_adm_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Imobiliária > Lançamentos extras do proprietário
	extras_contrato_adm: () => {
		const f = require('../imobiliaria/contrato_adm_extra_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Shopping > Locações
	locacoes_shopping: () => {
		const f = require('../imobiliaria/shp_locacao_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Shopping > Extras
	extras_shopping: () => {
		const f = require('../imobiliaria/shp_extra_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Shopping > Ordens de faturamento
	ordens_shopping: () => {
		const f = require('../imobiliaria/shp_ordem_fatur_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Shopping > Ordens de chamada de capital
	chamadas_capital: () => {
		const f = require('../imobiliaria/shp_chamada_capital_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Shopping > Histórico de boxes
	historico_boxes: () => {
		const f = require('../imobiliaria/box_historico_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Imobiliária > Lançamentos extras da locação
	extras_locacao: () => {
		const f = require('../imobiliaria/locacao_extra_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Imobiliária > Histórico de locações
	historico_locacao: () => {
		const f = require('../imobiliaria/locacao_historico_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Imobiliária > Faturamento de loja
	faturamento_loja: () => {
		const f = require('../imobiliaria/locacao_faturloja_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Imobiliária > Ordens de Faturamento > Aluguéis
	ordens_locacao: () => {
		const f = require('../imobiliaria/ordem_locacao_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Imobiliária > Ordens de Faturamento > Repasse
	ordens_repasse: () => {
		const f = require('../imobiliaria/ordem_repasse_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Imobiliária > Recibos > Consulta recibos do proprietário
	recibos_proprietario: () => {
		const f = require('../imobiliaria/recibo_proprietario_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Imobiliária > Relatórios gerenciais > Repasse personalizado
	repasse_personalizado: () => {
		const f = require('../imobiliaria/repasse_personalizado_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Imobiliária > Relatórios gerenciais > Recebimentos por imóvel
	recebimentos_imovel: () => {
		const f = require('../imobiliaria/recebimento_imovel_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Imobiliária > Relatórios gerenciais > Movimento de aluguel por período
	movimento_aluguel: () => {
		const f = require('../imobiliaria/movimento_aluguel_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Imobiliária > Imposto de renda > Consulta Dimob
	consulta_dimob: () => {
		const f = require('../imobiliaria/dimob_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Imobiliária > Imposto de renda > Consulta imposto de renda
	imposto_renda: () => {
		const f = require('../imobiliaria/imposto_renda_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Imobiliária > Contratos de locação
	locacoes: () => {
		const f = require('../imobiliaria/locacao_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Imobiliária > Contratos de locação vencidos (mesmo catálogo, outro padrão)
	locacoes_vencidas: () => {
		const f = require('../imobiliaria/locacao_filtros');
		return { colunas: f.colunasVencidas(), permitido: f.permitido };
	},
	// Imobiliária > Reajuste anual de aluguel
	reajuste_aluguel: () => {
		const f = require('../imobiliaria/reajuste_aluguel_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Vendas > Cadastros > Serviços > Grupos
	grupos_servicos: () => {
		const f = require('../compra/grupo_servico_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Vendas > Tributações > Tabela Camex
	camex: () => {
		const f = require('./camex_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Compras > Custos e preços > Desbloqueio de produtos
	produtos_desbloqueio: () => {
		const f = require('../compra/desbloqueio_produtos');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Compras > Custos e preços > Reajuste de preços (as colunas de custo aparecem com cadeado sem a 009.11)
	reajuste_precos: () => {
		const f = require('../compra/reajuste_precos');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	tabelas_preco: () => {
		const f = require('../compra/tabela_preco_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	roteiros_producao: () => {
		const f = require('../ppcp/roteiro_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	orcamentos_compra: () => {
		const f = require('../compra/orcamento_compra_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Compras > Pedidos de compra: mesmo catálogo dos orçamentos (o "Nº / data" mostra a data do pedido)
	pedidos_compra: () => {
		const f = require('../compra/orcamento_compra_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	cotacoes_compra: () => {
		const f = require('../compra/cotacao_compra_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	solicitacoes_compra: () => {
		const f = require('../compra/solicitacao_compra_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	necessidade_compra: () => {
		const f = require('../compra/necessidade_compra_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Montagem > Necessidades de montagem
	necessidade_montagem: () => {
		const f = require('../compra/necessidade_montagem_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Vendas > Relatórios gerenciais > Produtos pendentes (nomes de Identificação 1/2 e marca pelos parâmetros)
	produtos_pendentes: () => {
		const f = require('../vendas/produtos_pendentes_filtros');
		return { colunas: f.colunasComRotulos, permitido: f.permitido };
	},
	// Compras > Estoque > Planilha do estoque geral (nomes de Identificação 1/2 e marca pelos parâmetros)
	planilha_estoque: () => {
		const f = require('../compra/planilha_estoque_filtros');
		return { colunas: f.colunasComRotulos, permitido: f.permitido };
	},
	// Vendas > Relatórios gerenciais > Produtos sem movimentação (nomes de Identificação 1/2 e marca pelos parâmetros)
	produtos_sem_movimento: () => {
		const f = require('../vendas/produtos_sem_movimento_filtros');
		return { colunas: f.colunasComRotulos, permitido: f.permitido };
	},
	// Financeiro > Relatórios gerenciais > Relatório de recebimentos (relatório 375): colunas do analítico
	relatorio_recebimentos: () => {
		const f = require('../financeiro/relatorio_recebimentos_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Financeiro > Relatórios gerenciais > Relatório de pagamentos (relatório 386): colunas do analítico
	relatorio_pagamentos: () => {
		const f = require('../financeiro/relatorio_pagamentos_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Financeiro > Relatórios gerenciais > Relatório de rateios: colunas do analítico
	relatorio_rateios: () => {
		const f = require('../financeiro/relatorio_rateios_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	contas_receber: () => {
		const f = require('../financeiro/contas_receber_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	cobranca: () => {
		const f = require('../financeiro/cobranca_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Financeiro > Conciliação bancária: abas Extrato e Lançamentos
	conciliacao_extrato: () => {
		const f = require('../financeiro/conciliacao_bancaria_filtros');
		return { colunas: f.colunasExtrato(), permitido: f.permitido };
	},
	conciliacao_lancamentos: () => {
		const f = require('../financeiro/conciliacao_bancaria_filtros');
		return { colunas: f.colunasLancamentos(), permitido: f.permitido };
	},
	conciliacao_saldos: () => {
		const f = require('../financeiro/conciliacao_bancaria_filtros');
		return { colunas: f.colunasSaldos(), permitido: f.permitido };
	},
	contas_pagar: () => {
		const f = require('../financeiro/contas_pagar_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	faturamentos: () => {
		const f = require('../financeiro/faturamento_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	contas_movimento: () => {
		const f = require('../financeiro/contas_movimento_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	formas_pagamento: () => {
		const f = require('../financeiro/forma_pagamento_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	tipos_recebimento: () => {
		const f = require('../financeiro/tipo_recebimento_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	planos_financeiros: () => {
		const f = require('../financeiro/plano_financeiro_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Vendas > Ocorrências de entrega (arquivo OCOREN)
	ocorrencias_entrega: () => {
		const f = require('../vendas/ocorrencia_entrega_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	separacao_ocorrencias: () => {
		const f = require('../vendas/separacao_ocorrencia_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Vendas > Relatórios gerenciais > Pedidos por produto: visão "itens" e visão "por produto"
	pedidos_produto: () => {
		const f = require('../vendas/pedidos_produto_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	pedidos_produto_resumo: () => {
		const f = require('../vendas/pedidos_produto_filtros');
		return { colunas: f.colunasResumo(), permitido: f.permitido };
	},
	// Vendas > Relatórios gerenciais > Produtos locados: visão "itens" e visões somadas (por produto e por cliente)
	produtos_locados: () => {
		const f = require('../vendas/produtos_locados_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	produtos_locados_resumo: () => {
		const f = require('../vendas/produtos_locados_filtros');
		return { colunas: f.colunasResumo(), permitido: f.permitido };
	},
	centros_custo: () => {
		const f = require('../financeiro/centro_custo_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Financeiro > Cadastros > Projetos (obras)
	projetos: () => {
		const f = require('./projeto_filtros');
		// VT, survey e projeto só nas bases com o script_projeto_vt_survey.sql
		return { colunas: () => f.colunasDisponiveis(), permitido: f.permitido };
	},
	// Projetos > Resumo dos projetos (colunas de pagar/receber/vendas/OPs/atividades só com a permissão da tela de origem)
	resumo_projetos: () => {
		const f = require('./projeto_carteira_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Financeiro > Cadastros > Atividades do projeto (código no ProJuris só com a integração ligada)
	projeto_atividades: () => {
		const f = require('./projeto_atividade_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Projetos > Tarefas e Minhas tarefas
	projeto_tarefas: () => {
		const f = require('./projeto_tarefa_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Projetos > Horas > Apontamentos
	projeto_apontamentos: () => {
		const f = require('./projeto_apontamento_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Projetos > Horas > Custo/hora da equipe
	colaborador_custo_hora: () => {
		const f = require('./colaborador_custo_hora_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Projetos > Horas > Capacidade da equipe
	colaborador_jornada: () => {
		const f = require('./colaborador_jornada_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Compras > Avaliação de fornecedores
	avaliacao_fornecedor: () => {
		const f = require('../compra/avaliacao_fornecedor_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Compras > Ocorrências de fornecedor
	fornecedor_ocorrencia: () => {
		const f = require('../compra/fornecedor_ocorrencia_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Compras > Estoque > Lotes e séries
	lotes_series: () => {
		const f = require('../compra/lote_serie_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Compras > Estoque > Acertos de estoque
	acertos_estoque: () => {
		const f = require('../compra/acerto_estoque_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Compras > Estoque > Acertos MPT (mercadoria em poder de terceiros)
	acertos_mpt: () => {
		const f = require('../compra/acerto_mpt_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Compra e Estoque > Estoque > Balanços
	balancos: () => {
		const f = require('../compra/balanco_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Compras > Estoque > Corretor de estoque
	corretor_estoque: () => {
		const f = require('../compra/corretor_estoque_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Compras > Estoque > Movimentação de estoque: as duas grids e o painel (indicadores e gráficos escolhidos).
	// Colunas e itens de custo aparecem para todos; sem a 009.11 a tela mostra o cadeado no lugar do valor
	estoque_posicao: () => {
		const f = require('../compra/movimentacao_estoque_filtros');
		return { colunas: f.colunasPosicao, permitido: async () => () => true };
	},
	estoque_movimentos: () => {
		const f = require('../compra/movimentacao_estoque_filtros');
		return { colunas: f.colunasMovimentos, permitido: async () => () => true };
	},
	estoque_painel: () => {
		const f = require('../compra/movimentacao_estoque_filtros');
		return { colunas: f.itensPainel, permitido: async () => () => true };
	},
	// Compras e Estoque > Transferências entre setores
	transferencias_setores: () => {
		const f = require('../compra/transferencia_setores_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Compras e Estoque > Lotes de montagem
	lotes_montagem: () => {
		const f = require('../compra/lote_montagem_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Compras e Estoque > Requisições
	requisicoes: () => {
		const f = require('../compra/requisicoes_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Vendas > Comissões > Gerenciador de comissões (colunas restritas só com 072.04)
	vendas_comissoes: () => {
		const f = require('../vendas/comissao_gerenciador_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Financeiro > Clientes > Créditos de clientes
	creditos_clientes: () => {
		const f = require('../financeiro/credito_cliente_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Financeiro > Fornecedores > Créditos de fornecedores
	creditos_fornecedores: () => {
		const f = require('../financeiro/credito_fornecedor_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Financeiro > Cadastros > Cotação de sucata
	cotacoes_sucata: () => {
		const f = require('../financeiro/cotacao_sucata_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Financeiro > Cadastros > Despesas de viagem
	despesas_viagem: () => {
		const f = require('../financeiro/despesa_viagem_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Financeiro > Pagamentos > Solicitação de viagem
	solicitacoes_viagem: () => ({ colunas: require('../../services/financeiro/solicitacao_viagem/catalogo').colunas(), permitido: async () => () => true }),
	// Financeiro > Gestão de pessoal > Sistemas de folha
	sistemas_folha: () => {
		const f = require('../financeiro/sistema_folha_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Financeiro > Gestão de pessoal > Vencimentos/descontos
	vencimentos_descontos: () => ({ colunas: require('../../services/financeiro/vencimento_desconto/catalogo').colunas(), permitido: async () => () => true }),
	// Financeiro > Gestão de pessoal > Holerites
	holerites: () => ({ colunas: require('../../services/financeiro/holerite/catalogo').colunas(), permitido: async () => () => true }),
	// Financeiro > Cadastros > Índice financeiro
	indices_financeiros: () => {
		const f = require('../financeiro/indice_financeiro_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Financeiro > Cadastros > Feriados
	feriados: () => {
		const f = require('../financeiro/feriado_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Parâmetros > Modelos de documentos
	modelos_documentos: () => {
		const f = require('./documento_modelo_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Financeiro > Modelos de carta de cobrança
	modelos_carta_cobranca: () => {
		const f = require('../financeiro/modelo_carta_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Financeiro > Cadastros > Redes e bandeiras de cartão
	bandeiras_cartao: () => {
		const f = require('../financeiro/cartao_bandeira_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Financeiro > Movimentação > Descontos de duplicatas
	descontos_duplicatas: () => {
		const f = require('../financeiro/desconto_duplicata_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Financeiro > Recebimentos > Links de pagamento
	links_pagamento: () => {
		const f = require('../financeiro/link_pagamento_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Financeiro > Pagamentos > Cheques emitidos
	cheques_emitidos: () => {
		const c = require('../../services/financeiro/cheque_emitido/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Financeiro > Recebimentos > Cheques recebidos
	cheques_recebidos: () => {
		const c = require('../../services/financeiro/cheque_recebido/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Financeiro > Recebimentos > Depósitos de cheques
	depositos_cheques: () => {
		const c = require('../../services/financeiro/deposito_cheque/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Financeiro > Cenários
	cenarios: () => {
		const c = require('../../services/financeiro/cenario/catalogo');
		return { colunas: c.colunas(), permitido: c.permitido };
	},
	// Financeiro > Pagamentos > Férias > Controle de férias (remuneração só com a 1011.01)
	ferias: () => {
		const c = require('../../services/financeiro/ferias/catalogo');
		const helper = require('../../utils/helper.util');
		return { colunas: c.colunas(), permitido: async (req) => c.permitidoPara(await helper.verificarPermissao('1011.01', req.userId)) };
	},
	// Financeiro > Movimento de cheques > Descontos de cheques
	descontos_cheques: () => {
		const c = require('../../services/financeiro/desconto_cheque/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Financeiro > Cartões recebidos (Movimento e Conciliação)
	cartoes_recebidos: () => {
		const c = require('../../services/financeiro/cartoes_recebidos/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Venda e Faturamento > Cadastros > Padronizados
	padronizados: () => {
		const c = require('../../services/vendas/padronizado/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Venda e Faturamento > Cadastros > Regras de comissão
	regras_comissao: () => {
		const c = require('../../services/vendas/regra_comissao/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Venda e Faturamento > Cadastros > Produtos > Características (sem as colunas de orçamento nos bancos sem carac_orca, ver consulta.opcoesBanco)
	// Editora > Cadastro
	editora_tipos_periodico: () => {
		const s = require('../../services/editora/tipo_periodico');
		return { colunas: s.colunas(), permitido: async () => () => true };
	},
	editora_periodicidades: () => {
		const s = require('../../services/editora/periodicidade');
		return { colunas: s.colunas(), permitido: async () => () => true };
	},
	editora_periodicos: () => {
		const s = require('../../services/editora/periodico');
		return { colunas: s.colunas(), permitido: async () => () => true };
	},
	editora_midias: () => {
		const s = require('../../services/editora/midia');
		return { colunas: s.colunas(), permitido: async () => () => true };
	},
	editora_contratos: () => {
		const s = require('../../services/editora/contratos/lista');
		return { colunas: s.colunas(), permitido: async () => () => true };
	},
	editora_apuracoes: () => {
		const s = require('../../services/editora/direitos_autorais/apuracao');
		return { colunas: s.colunas(), permitido: async () => () => true };
	},
	editora_comissoes: () => {
		const s = require('../../services/editora/direitos_autorais/comissao');
		return { colunas: s.colunas(), permitido: async () => () => true };
	},
	caracteristicas: () => {
		const c = require('../../services/vendas/caracteristica/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Vendas > Documentos fiscais recebidos (MD-e)
	documentos_recebidos: () => {
		const c = require('../../services/fiscal/dfe/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Contábil e Escrita > Relatórios gerenciais > Créditos de CBS/IBS
	creditos_ibscbs: () => {
		const c = require('../../services/fiscal/credito_ibscbs/catalogo');
		return { colunas: c.colunas('CBS'), permitido: async () => () => true };
	},
	// Contábil e Escrita > Relatórios gerenciais > Débitos de CBS
	debitos_cbs: () => {
		const c = require('../../services/fiscal/debito_cbs/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Contábil e Escrita > Relatórios gerenciais > Pagamentos de CBS
	pagamento_cbs: () => {
		const c = require('../../services/fiscal/pagamento_cbs/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Venda e Faturamento > Produtos > Classificação de produtos
	classificacao_produto: () => {
		const c = require('../../services/vendas/classificacao_produto/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Venda e Faturamento > Cadastros > Localidades (a distância some nos bancos sem a coluna, ver consulta.estrutura)
	localidades: () => {
		const c = require('../../services/vendas/localidade/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Venda e Faturamento > Cadastros > Tipos de OS
	tipos_os: () => {
		const c = require('../../services/vendas/tipo_os_cadastro/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Venda e Faturamento > Produtos > Etiquetas do produto
	etiquetas_produto: () => {
		const c = require('../../services/vendas/etiqueta_produto/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Venda e Faturamento > Produtos > Modelos de produto
	modelos_produto: () => {
		const c = require('../../services/vendas/modelo_produto/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Venda e Faturamento > Produtos > Alteração dinâmica de produtos (passo 1, escolha dos produtos)
	produtos_alteracao: () => {
		const s = require('../../services/vendas/produto_alteracao');
		return { colunas: async () => s.catalogo.colunas((await s.consulta.estrutura()).cad_prod), permitido: async () => () => true };
	},
	// Venda e Faturamento > Serviços > Cadastro
	servicos: () => {
		const c = require('../../services/vendas/servico_cadastro/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Venda e Faturamento > Serviços > Serviços padronizados (mesmo cadastro, tipo S)
	padronizados_servicos: () => {
		const c = require('../../services/vendas/padronizado/catalogo');
		return { colunas: c.colunas('S'), permitido: async () => () => true };
	},
	// Venda e Faturamento > Cadastros > Regras de desconto
	regras_desconto: () => {
		const c = require('../../services/vendas/regra_desconto/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Tributações > Regras de IPI e II
	regras_ipi: () => {
		const c = require('../../services/geral/regra_ipi/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Tributações > Regras de Cofins, PIS/Pasep e CSLL
	regras_cofins: () => {
		const c = require('../../services/geral/regra_cofins/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Tributações > Regras de ICMS
	regras_icms: () => {
		const c = require('../../services/geral/regra_icms/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Tributações > Regras de IBS e CBS
	regras_ibscbs: () => {
		const c = require('../../services/geral/regra_ibscbs/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Tributações > Regras de CFOP
	regras_cfop: () => {
		const c = require('../../services/geral/regra_cfop/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Tributações > Regras de contribuição previdenciária
	regras_contribprev: () => {
		const c = require('../../services/geral/regra_contribprev/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Tributações > Regras de ICMS do CT-e
	regras_icms_cte: () => {
		const c = require('../../services/geral/regra_icms_cte/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Tributações > Regras de PIS/COFINS do CT-e
	regras_pis_cofins_cte: () => {
		const c = require('../../services/geral/regra_pis_cofins_cte/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Tributações > Itens da lista de serviços (LC 116)
	itens_lista_servico: () => {
		const c = require('../../services/geral/item_lista_servico/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	itens_servico_nbs: () => {
		const c = require('../../services/geral/item_servico_nbs/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Vendas > Formar lote
	lotes_pedido: () => {
		const c = require('../../services/vendas/lote_pedido/catalogo');
		return { colunas: c.colunas(), permitido: c.permitido };
	},
	// Vendas > Ordem de Faturamento
	ordens_faturamento: () => ({ colunas: require('../../services/vendas/ordem_faturamento/catalogo').colunas(), permitido: async () => () => true }),
	// Vendas > Impressão em lote (faturamentos)
	faturamentos_impressao_lote: () => {
		const c = require('../../services/vendas/impressao_faturamento/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Vendas > Impressão de pedidos em lote
	pedidos_impressao_lote: () => {
		const c = require('../../services/vendas/impressao_pedido_lote/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Vendas > Mapa de carga
	mapas_carga: () => {
		const c = require('../../services/vendas/mapa_carga/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Faturamento > Expedição
	expedicoes: () => {
		const c = require('../../services/vendas/expedicoes/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Vendas > Notas Fiscais Qive
	notas_qive: () => {
		const c = require('../../services/vendas/notas_qive/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Vendas > Notas Fiscais de Serviço Qive
	nfse_qive: () => {
		const c = require('../../services/vendas/nfse_qive/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Vendas > Conhecimentos de Transporte Qive
	cte_qive: () => {
		const c = require('../../services/vendas/cte_qive/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Vendas > Conta Corrente do Vendedor
	conta_corrente_vendedor: () => {
		const c = require('../../services/vendas/conta_corrente_vendedor/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Vendas > Controle de Sucata
	controle_sucata: () => {
		const c = require('../../services/vendas/controle_sucata/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Vendas > Notas de débito de antecipações
	nota_debito_antecipacao: () => {
		const c = require('../../services/vendas/nota_debito_antecipacao/catalogo');
		return { colunas: c.colunas(), permitido: c.permitido };
	},
	// Vendas > Integração Xkey Marketplace > Categorias
	xkm_categorias: () => ({ colunas: () => require('./xkey_marketplace').colunasDe('categorias'), permitido: async () => () => true }),
	// Vendas > Integração Xkey Marketplace > SubCategorias
	xkm_subcategorias: () => ({ colunas: () => require('./xkey_marketplace').colunasDe('subcategorias'), permitido: async () => () => true }),
	// Vendas > Integração Xkey Marketplace > Canais Vendas
	xkm_canais: () => ({ colunas: () => require('./xkey_marketplace').colunasDe('canais'), permitido: async () => () => true }),
	// Vendas > Acerto de Venda Ambulante
	acerto_ambulante: () => {
		const c = require('../../services/vendas/acerto_ambulante/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Venda e Faturamento > CT-e > Relatório CTE
	relatorio_cte: () => {
		const c = require('../../services/vendas/relatorio_cte/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Vendas > Marketplace > Tipos de Lançamento de Comissão Marketplace
	tipo_lancamento_comissao: () => {
		const c = require('../../services/vendas/tipo_lancamento_comissao/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Venda e Faturamento > Relatórios gerenciais > Relatórios MDF-e
	relatorio_mdfe: () => {
		const c = require('../../services/vendas/relatorio_mdfe/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Vendas > Marketplace > Gerenciador de Comissão Marketplace
	gestao_comissao_marketplace: () => {
		const c = require('../../services/vendas/gestao_comissao_marketplace/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Vendas > Marketplace > Regras Comissão Marketplace
	regra_comissao_marketplace: () => {
		const c = require('../../services/vendas/regra_comissao_marketplace/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Tagliari > Planilhas de emplacamento
	planilhas_emplacamento: () => {
		const c = require('../../services/geral/tagliari_planilha/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Venda e Faturamento > Cadastros > Tipos de veículo (sem o valor por km nos bancos que não têm a coluna)
	tipos_veiculo: () => {
		const c = require('../../services/geral/tipo_veiculo/catalogo');
		const { estrutura } = require('../../services/geral/tipo_veiculo/consulta');
		return { colunas: async () => c.colunas(await estrutura()), permitido: async () => () => true };
	},
	// Venda e Faturamento > Cadastros > Exceções de bloqueio de vendas
	excecoes_bloqueio: () => {
		const c = require('../../services/vendas/excecao_bloqueio/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	// Venda e Faturamento > Cadastros > Metas de vendas
	metas_vendas: () => {
		const c = require('../../services/vendas/meta_venda/catalogo');
		return { colunas: c.colunas(), permitido: async () => () => true };
	},
	bancos: () => {
		const f = require('../financeiro/banco_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	caixa_balcao: () => {
		const f = require('../financeiro/caixa_balcao_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	produtos: () => {
		const f = require('../compra/produto_filtros');
		return { colunas: f.colunasCompletas, permitido: f.permissaoDosCampos };
	},
	// Cadastros > Produtos > Grades
	grades: () => {
		const f = require('./grade_filtros');
		return { colunas: () => f.colunasCompletas(), permitido: f.permitido };
	},
	// Cadastros > Produtos > Características de grade
	caracteristicas_grade: () => {
		const f = require('./carac_grade_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Cadastros > Produtos > Marcas
	marcas_produtos: () => {
		const f = require('./marca_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Cadastros > Produtos > Grupos
	grupos_produtos: () => {
		const f = require('./grupo_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Cadastros > Produtos > Subgrupos
	subgrupos_produtos: () => {
		const f = require('./subgrupo_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Cadastros > Produtos > Categorias
	categorias_produtos: () => {
		const f = require('./categoria_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Cadastros > Produtos > Unidades de medida
	unidades_medida: () => {
		const f = require('../compra/unidade_medida_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	atividades: () => {
		const f = require('../parametro/atividade_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Parâmetros e Configurações > Eventos de impressão de usuário
	eventos_impressao: () => {
		const f = require('../parametro/eventos_impressao_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Venda e Faturamento > Gestão de Vendas > Configuração de Email (modelos de e-mail)
	gestao_vendas_modelos: () => {
		const f = require('../../services/vendas/gestao_vendas/modelos_email_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Parâmetros e Configurações > Assistentes conectados
	assistentes: () => {
		const f = require('../parametro/assistentes_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Parâmetros e Configurações > Tabela IBPT
	ibpt: () => {
		const f = require('../parametro/ibpt_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Parâmetros e Configurações > Eventos de custos e preços
	eventos_custos: () => {
		const f = require('../parametro/eventos_custos_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// Parâmetros e Configurações > Novidades
	novidades: () => {
		const f = require('../parametro/novidade_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	niveis_margem: () => {
		const f = require('../compra/nivel_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	margens_adicionais: () => {
		const f = require('../compra/margem_adicional_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	redes_grupos: () => {
		const f = require('./rede_grupo_filtros');
		// Colunas das cores só com o script_redes_cores.sql aplicado
		return { colunas: f.colunasDisponiveis, permitido: f.permitido };
	},
	regioes: () => {
		const f = require('./regiao_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	subregioes: () => {
		const f = require('./subregiao_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// PPCP > Previsão de carregamento (colunas da grid de itens de cada pedido)
	previsao_carregamento: () => {
		const f = require('../ppcp/previsao_carregamento_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// PPCP > Retrabalhos
	retrabalhos: () => {
		const f = require('../ppcp/retrabalho_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	ordens_producao: () => {
		const f = require('../ppcp/ordens_producao_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	// PPCP > Operações/Apontamentos (GET /operacoes/painel/lista)
	ppcp_operacoes: () => {
		const f = require('../ppcp/operacao_filtros');
		return { colunas: f.colunas(), permitido: f.permitido };
	},
	...Object.fromEntries(['vendas_pedidos', 'vendas_orcamentos', 'vendas_os', 'vendas_contratos', 'vendas_controle_pedidos'].map((chave) => [chave, () => {
		const f = require('../vendas/pedido_venda_filtros');
		return { colunas: f.colunas(f.TELAS_GRID[chave]), permitido: f.permitido };
	}])),
	// PPCP > Cadastros auxiliares (ppcp_celulas, ppcp_maquinas, ppcp_recursos, ppcp_ferramentas, ppcp_conjuntos, ppcp_motivos_perda, ppcp_operadores)
	...require('../ppcp/cadastros').telasGrid(),
	// Pedagogia > Cursos: pedagogia_cursos, pedagogia_pacotes, pedagogia_sub_pacotes
	...require('../pedagogia/cadastros').telasGrid(),
};

const formulario = (tela) => `SAXWEB:${tela}`;

async function tela(req, res) {
	const nome = String(req.params.tela || '');
	if (!TELAS[nome]) {
		res.status(404).json({ message: 'Tela sem colunas configuráveis.' });
		return null;
	}
	const t = TELAS[nome]();
	return { nome, catalogo: typeof t.colunas === 'function' ? await t.colunas() : t.colunas, permitido: await t.permitido(req) };
}

async function lerEscolhidas(usuario, nome) {
	const [r] = await consultar(`
		SELECT CONFIGURACAO c FROM configuracao_grid_usuario
		 WHERE LIG_ID_USUARIO = :usuario AND FORMULARIO = :formulario AND COMPONENTE = 'grid' ORDER BY ID DESC LIMIT 1`,
	{ usuario, formulario: formulario(nome) });
	if (!r) return null;
	try {
		const dados = JSON.parse(Buffer.isBuffer(r.c) ? r.c.toString('latin1') : r.c);
		return Array.isArray(dados.colunas) ? dados.colunas : null;
	} catch (e) {
		return null;
	}
}

/** GET /grid_preferencia/:tela — colunas possíveis, as padrão e as escolhidas pelo usuário (null = padrão). */
module.exports.read = async function (req, res) {
	try {
		const t = await tela(req, res);
		if (!t) return;
		const escolhidas = await lerEscolhidas(Number(req.userId) || 0, t.nome);
		res.json({
			colunas: colunasGrid.catalogoPublico(t.catalogo, t.permitido),
			padrao: colunasGrid.colunasPadrao(t.catalogo, t.permitido),
			escolhidas: escolhidas ? colunasGrid.colunasValidas(t.catalogo, escolhidas, t.permitido) : null,
		});
	} catch (erro) {
		console.error('Erro ao ler as colunas da grid:', erro);
		res.status(500).json({ message: 'Erro ao carregar as colunas da grid.' });
	}
};

/** PUT /grid_preferencia/:tela { colunas: [...] } — grava a escolha (igual ao padrão = volta ao padrão). */
module.exports.update = async function (req, res) {
	try {
		const t = await tela(req, res);
		if (!t) return;
		const usuario = Number(req.userId) || 0;
		const colunas = colunasGrid.colunasValidas(t.catalogo, (req.body || {}).colunas, t.permitido);
		if (colunas.filter((c) => !t.catalogo[c].fixa).length === 0) {
			return res.status(422).json({ message: 'Escolha ao menos uma coluna além das fixas.', erros: ['Escolha ao menos uma coluna além das fixas.'] });
		}
		await executar('DELETE FROM configuracao_grid_usuario WHERE LIG_ID_USUARIO = :usuario AND FORMULARIO = :formulario AND COMPONENTE = \'grid\'',
			{ usuario, formulario: formulario(t.nome) });
		const padrao = colunasGrid.colunasPadrao(t.catalogo, t.permitido);
		if (colunas.join(',') !== padrao.join(',')) {
			await executar(`
				INSERT INTO configuracao_grid_usuario (LIG_ID_USUARIO, FORMULARIO, COMPONENTE, CONFIGURACAO, PADRAO)
				VALUES (:usuario, :formulario, 'grid', :configuracao, NULL)`,
			{ usuario, formulario: formulario(t.nome), configuracao: JSON.stringify({ colunas }) });
		}
		res.json({ message: 'Colunas da grid salvas.', escolhidas: colunas });
	} catch (erro) {
		console.error('Erro ao salvar as colunas da grid:', erro);
		res.status(500).json({ message: 'Erro ao salvar as colunas da grid.' });
	}
};

/** DELETE /grid_preferencia/:tela — volta às colunas padrão. */
module.exports.delete = async function (req, res) {
	try {
		const t = await tela(req, res);
		if (!t) return;
		await executar('DELETE FROM configuracao_grid_usuario WHERE LIG_ID_USUARIO = :usuario AND FORMULARIO = :formulario AND COMPONENTE = \'grid\'',
			{ usuario: Number(req.userId) || 0, formulario: formulario(t.nome) });
		res.json({ message: 'Colunas padrão restauradas.', escolhidas: colunasGrid.colunasPadrao(t.catalogo, t.permitido) });
	} catch (erro) {
		console.error('Erro ao restaurar as colunas da grid:', erro);
		res.status(500).json({ message: 'Erro ao restaurar as colunas padrão.' });
	}
};
