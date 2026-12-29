const { QueryTypes } = require('sequelize');
const principal = require('../databases/sq_principal');
const bancoEmpresa = require('./banco_empresa');

/*
 * Catálogo único das integrações da Loja de integrações (SAX Web) e da leitura "ligada no desktop".
 *
 * Cada integração:
 *   chave          identificador (gravado em integracao_empresa.INTEGRACAO; nunca mude uma chave existente)
 *   nome           como o usuário vê (o WhatsApp oficial se chama sempre "XKEYchat")
 *   bloco          chave de BLOCOS
 *   descricao      uma linha, para o usuário
 *   logo           nome do arquivo em saxweb3.0/public/dist/img/integracoes/ (sem extensão); sem arquivo, o front usa monograma
 *   cor            cor da marca (monograma e detalhe do cartão)
 *   nivel          empresa | sistema | conta
 *   web            refeita (tem tela no SAX Web) | a_refatorar (só no desktop) | informativa (nível sistema/conta: só mostra onde fica)
 *                  | descontinuada (versão antiga sem migração automática: o aviso diz para qual passar)
 *                  | em_desenvolvimento (ainda não liberada em lugar nenhum: não ativa; o aviso diz o que falta)
 *   flag           como ler o "ligado" no desktop: lista de { tabela, coluna, valores, empresa } (tabela integracao_*) ou { empresas: coluna, valores,
 *                  preenchidas } (preenchidas = outras colunas da empresa que precisam ter valor)
 *   tela           rota do SAX Web (refeita / informativa com tela)
 *   caminhoDesktop caminho do menu do SAX desktop (aviso das a refatorar); nas informativas sem tela, o texto do aviso
 *   aviso          (opcional) texto próprio do aviso, quando a integração não tem tela no desktop
 *   local          texto do selo "Configurado em …" (informativas)
 *   permissoes     (refeitas) permissões que abrem a tela; qualquer uma basta
 *
 * Ativar na Loja só registra (integracao_empresa); ligar de verdade é na tela de cada integração.
 */

const MENU = 'Supervisor > Cadastro/parâmetros de empresas > clique com o botão direito na empresa > Integrações > ';
const CADASTRO = 'Supervisor > Cadastro/parâmetros de empresas > Alterar a empresa > aba Parâmetros > Integrações > ';

const BLOCOS = [
    { chave: 'lojas', titulo: 'Lojas virtuais', descricao: 'Produtos, preços, estoque e pedidos da loja virtual.' },
    { chave: 'marketplaces', titulo: 'Marketplaces e hubs', descricao: 'Venda em marketplaces, direto ou por um hub.' },
    { chave: 'forca_vendas', titulo: 'Força de vendas e B2B', descricao: 'Pedidos dos vendedores externos e portais B2B.' },
    { chave: 'pagamentos', titulo: 'Pagamentos e bancos', descricao: 'Cartões, links de pagamento, cobrança e extratos.' },
    { chave: 'logistica', titulo: 'Logística e fretes', descricao: 'Cotação de frete, etiquetas, rastreio e armazéns.' },
    { chave: 'fiscal', titulo: 'Fiscal e contábil', descricao: 'Documentos fiscais e envio para a contabilidade.' },
    { chave: 'mensageria', titulo: 'Mensageria e CRM', descricao: 'WhatsApp, marketing e relacionamento com o cliente.' },
    { chave: 'erp', titulo: 'ERP, WMS e automação', descricao: 'Outros sistemas, coletores, PDV e balanças.' },
    { chave: 'assinatura', titulo: 'Assinatura eletrônica', descricao: 'Contratos e documentos assinados pela internet.' },
];

const tab = (tabela, coluna = 'ATIVO', valores = ['S'], empresa = 'EMPRESA_ID') => ({ tabela, coluna, valores, empresa });
const emp = (coluna, valores = ['S'], preenchidas = []) => ({ empresas: coluna, valores, preenchidas });
const desktop = (chave, nome, bloco, descricao, cor, flag, caminho, extra = {}) => ({
    chave, nome, bloco, descricao, logo: chave, cor, nivel: 'empresa', web: 'a_refatorar', flag, caminhoDesktop: caminho, ...extra,
});
const informativa = (chave, nome, bloco, descricao, cor, nivel, local, extra = {}) => ({
    chave, nome, bloco, descricao, logo: chave, cor, nivel, web: 'informativa', flag: [], local, ...extra,
});

const INTEGRACOES = [
    // Lojas virtuais
    {
        chave: 'tray', nome: 'Tray', bloco: 'lojas', logo: 'tray', cor: '#0f5fd7', nivel: 'empresa', web: 'refeita',
        descricao: 'Loja virtual Tray: pedidos e orçamentos da loja no MaestriaTech; cadastro, fotos, estoque e preços do MaestriaTech na loja, inclusive de grades e kits; nota e rastreio de volta à loja.',
        flag: [tab('integracao_tray')], tela: 'param/integracoes/tray', icone: 'fa-shopping-bag',
        caminhoDesktop: MENU + 'Tray', permissoes: ['1014.01', '315.01', '433.78'],
    },
    desktop('traycorp', 'Tray Corp', 'lojas', 'Plataforma Tray Corp para lojas de grande porte.', '#0b3f8f', [tab('integracao_traycorp')], MENU + 'Tray Corp'),
    {
        chave: 'lojaintegrada', nome: 'Loja Integrada', bloco: 'lojas', logo: 'lojaintegrada', cor: '#1abc9c', nivel: 'empresa', web: 'refeita',
        descricao: 'Loja virtual Loja Integrada: pedidos da loja no MaestriaTech; estoque e preços do MaestriaTech na loja; nota, rastreio e situação de volta à loja.',
        flag: [tab('integracao_lojaintegrada')], tela: 'param/integracoes/lojaintegrada', icone: 'fa-shopping-bag',
        caminhoDesktop: MENU + 'Loja Integrada', permissoes: ['1014.01', '315.01', '433.66'],
    },
    desktop('magento1', 'Magento 1', 'lojas', 'Integração antiga com lojas Magento 1.', '#ee672f', [emp('INTEGRACAO_MAGENTO_ATIVA')], CADASTRO + 'Magento', { logo: 'magento' }),
    {
        chave: 'magento2', nome: 'Magento 2', bloco: 'lojas', logo: 'magento', cor: '#ee672f', nivel: 'empresa', web: 'refeita',
        descricao: 'Lojas Magento 2 (Adobe Commerce): pedidos da loja no MaestriaTech; catálogo, fotos, estoque e preços do MaestriaTech na loja; nota, rastreio e cancelamento de volta à loja.',
        flag: [tab('integracao_magento2')], tela: 'param/integracoes/magento2', icone: 'fa-shopping-cart',
        caminhoDesktop: MENU + 'Magento 2', permissoes: ['1014.01', '315.01', '433.69'],
    },
    desktop('vtex', 'VTEX', 'lojas', 'Plataforma VTEX: catálogo, estoque, preços e pedidos.', '#f71963', [tab('integracao_vtex')], MENU + 'VTEX'),
    {
        chave: 'wapstore', nome: 'Wapstore', bloco: 'lojas', logo: 'wapstore', cor: '#5a2ca0', nivel: 'empresa', web: 'refeita',
        descricao: 'Loja virtual Wapstore: pedidos da loja no MaestriaTech; cadastro, fotos, estoque e preços do MaestriaTech na loja; nota, rastreio e postagem reversa de volta à loja.',
        flag: [tab('integracao_wapstore')], tela: 'param/integracoes/wapstore', icone: 'fa-shopping-bag',
        caminhoDesktop: MENU + 'Wapstore/CorpEM', permissoes: ['1014.01', '315.01', '433.36'],
    },
    {
        chave: 'commerceplus', nome: 'Commerceplus', bloco: 'lojas', logo: 'commerceplus', cor: '#0077b6', nivel: 'empresa', web: 'refeita',
        descricao: 'Loja virtual Commerceplus: pedidos e orçamentos da loja no MaestriaTech; cadastro, fotos, estoque e preços do MaestriaTech na loja; nota e rastreio de volta à loja.',
        flag: [tab('integracao_commerceplus')], tela: 'param/integracoes/commerceplus', icone: 'fa-shopping-bag',
        caminhoDesktop: MENU + 'Commerceplus', permissoes: ['1014.01', '315.01', '433.54'],
    },
    {
        chave: 'sisecommerce', nome: 'SIS eCommerce', bloco: 'lojas', logo: 'sisecommerce', cor: '#2b6cb0', nivel: 'empresa', web: 'refeita',
        descricao: 'Loja virtual SIS eCommerce: pedidos e orçamentos da loja no MaestriaTech; estoque e preços do MaestriaTech na loja.',
        flag: [tab('integracao_sisecommerce')], tela: 'param/integracoes/sisecommerce', icone: 'fa-shopping-basket',
        caminhoDesktop: MENU + 'SISeCommerce', permissoes: ['1014.01', '315.01', '433.72'],
    },
    desktop('gdplace', 'GDPLACE', 'lojas', 'Plataforma GDPLACE.', '#00897b', [tab('integracao_gdplace')], MENU + 'GDPLACE'),
    desktop('virtuemart', 'VirtueMart', 'lojas', 'Integração antiga com lojas VirtueMart (Joomla).', '#3b5998', [emp('INTEGRACAO_VIRTUEMART_ATIVA')], CADASTRO + 'VirtueMart'),
    desktop('saxweb_site', 'Site MaestriaTech', 'lojas', 'Site da MaestriaTech ligado ao MaestriaTech: turmas, eventos, contratos e pedidos.', '#1f4e79', [tab('integracao_saxweb'), emp('INTEGRASAXWEB')], MENU + 'MaestriaTech', { logo: 'xkey' }),
    {
        chave: 'distribuidor', nome: 'API Distribuidor', bloco: 'lojas', logo: 'distribuidor', cor: '#455a64', nivel: 'empresa', web: 'refeita',
        descricao: 'Pedidos das revendas pela API do distribuidor, com o integrador como projeto; produtos, preços e estoque do MaestriaTech no distribuidor.',
        flag: [tab('integracao_distribuidor')], tela: 'param/integracoes/distribuidor', icone: 'fa-truck-loading',
        caminhoDesktop: MENU + 'API-Distribuidor', permissoes: ['1014.01', '315.01', '1069.01'],
    },

    // Marketplaces e hubs
    desktop('mercadolivre', 'Mercado Livre', 'marketplaces', 'Anúncios, estoque e pedidos do Mercado Livre.', '#ffe600', [tab('integracao_mercadolivre')], MENU + 'Mercado Livre'),
    // Conciliação pela API da Shopee (docs/conciliacao_marketplace/06_shopee_api.md): aguarda a aprovação do cadastro de parceiro
    {
        chave: 'shopee', nome: 'Shopee', bloco: 'marketplaces', logo: 'shopee', cor: '#ee4d2d', nivel: 'empresa', web: 'em_desenvolvimento', flag: [],
        descricao: 'Concilia os repasses da Shopee: baixa os títulos das vendas e lança comissões, taxas e devoluções.',
        aviso: 'A integração direta com a Shopee está em desenvolvimento e aguarda a aprovação da Shopee para ser liberada. Até lá, os pedidos da Shopee podem entrar no MaestriaTech pelo MaestriaTech Marketplace ou pela AnyMarket.',
    },
    {
        chave: 'plug4market', nome: 'MaestriaTech Marketplace', bloco: 'marketplaces', logo: 'xkey', cor: '#1f4e79', nivel: 'empresa', web: 'refeita',
        descricao: 'Hub da MaestriaTech para vender em vários marketplaces: pedidos dos canais no MaestriaTech; estoque, preço e situação dos pedidos do MaestriaTech no marketplace.',
        flag: [tab('integracao_plug4market')], tela: 'param/integracoes/xkey-marketplace', icone: 'fa-store',
        caminhoDesktop: MENU + 'MaestriaTech Marketplace', permissoes: ['1014.01'],
    },
    {
        chave: 'anymarket', nome: 'AnyMarket', bloco: 'marketplaces', logo: 'anymarket', cor: '#6c2bd9', nivel: 'empresa', web: 'refeita',
        descricao: 'Hub AnyMarket: pedidos dos marketplaces no MaestriaTech; estoque e preços do MaestriaTech nos anúncios; nota, XML, rastreio e cancelamento de volta à AnyMarket.',
        flag: [tab('integracao_anymarket')], tela: 'param/integracoes/anymarket', icone: 'fa-store-alt',
        caminhoDesktop: MENU + 'AnyMarket', permissoes: ['1014.01', '315.01', '433.51'],
    },
    desktop('skyhub', 'SkyHub', 'marketplaces', 'Hub SkyHub (Americanas Marketplace).', '#e60014', [tab('integracao_skyhub')], MENU + 'Skyhub'),
    desktop('integracommerce', 'Integra Commerce', 'marketplaces', 'Hub Integra Commerce para marketplaces.', '#00a3e0', [tab('integracao_integracommerce')], MENU + 'Integra Commerce'),
    desktop('webcontinental', 'Webcontinental', 'marketplaces', 'Marketplace Webcontinental.', '#c8102e', [tab('integracao_webcontinental')], MENU + 'Webcontinental'),
    desktop('precode', 'Precode', 'marketplaces', 'Hub Precode: produtos, estoque, pedidos e fulfillment.', '#ff6a00', [emp('INTEGRACAO_PRECODE', ['ATIVO'])], CADASTRO + 'Precode'),
    desktop('mkx', 'MKX', 'marketplaces', 'Integração MKX: produtos, estoque e pedidos.', '#37474f', [emp('INTEGRACAO_MKX', ['ATIVO'])], CADASTRO + 'MKX'),

    // Força de vendas e B2B
    {
        chave: 'mercos', nome: 'Mercos', bloco: 'forca_vendas', logo: 'mercos', cor: '#2b9348', nivel: 'empresa', web: 'refeita',
        descricao: 'Força de vendas Mercos: clientes, produtos e pedidos dos vendedores.',
        flag: [tab('integracao_mercos', 'INTEGRACAO_MERCOS', ['ATIVO'])], tela: 'param/integracoes/mercos', icone: 'fa-handshake',
        caminhoDesktop: MENU + 'Mercos', permissoes: ['1014.01', '315.01'],
    },
    {
        chave: 'demander', nome: 'Demander', bloco: 'forca_vendas', logo: 'demander', cor: '#ff5722', nivel: 'empresa', web: 'refeita',
        descricao: 'Portal B2B Demander: pedidos e orçamentos do portal no MaestriaTech, com o cadastro dos clientes novos.',
        flag: [tab('integracao_demander')], tela: 'param/integracoes/demander', icone: 'fa-handshake',
        caminhoDesktop: MENU + 'Demander', permissoes: ['1014.01', '315.01', '433.94'],
    },
    desktop('solumobi', 'Solumobi', 'forca_vendas', 'Força de vendas Solumobi.', '#0288d1', [emp('INTEGRACAO_SOLUMOBI', ['ATIVO'])], CADASTRO + 'Solumobi'),

    // Pagamentos e bancos
    {
        chave: 'conciliadora', nome: 'Conciliadora (cartões)', bloco: 'pagamentos', logo: 'xkey', cor: '#1f4e79', nivel: 'empresa', web: 'refeita',
        descricao: 'Confere e concilia os recebimentos de cartão e Pix com a Conciliadora.',
        flag: [tab('integracao_conciliadora')], tela: 'param/integracoes/conciliadora', icone: 'fa-credit-card',
        caminhoDesktop: MENU + 'MaestriaTech Conciliação', permissoes: ['1014.01', '315.01'],
    },
    {
        chave: 'bbpay', nome: 'BB Pay', bloco: 'pagamentos', logo: 'bbpay', cor: '#fcfc30', nivel: 'empresa', web: 'refeita',
        descricao: 'Link de pagamento do Banco do Brasil com PIX e boleto para cobrar títulos a receber, com a baixa pela confirmação do pagamento.',
        flag: [tab('integracao_bbpay')], tela: 'param/integracoes/bb-pay', icone: 'fa-link',
        caminhoDesktop: MENU + 'Recebimentos > BBpay', permissoes: ['1014.01', '315.01'],
    },
    {
        chave: 'increazy', nome: 'MaestriaTech Pagamentos', bloco: 'pagamentos', logo: 'xkey', cor: '#1f4e79', nivel: 'empresa', web: 'refeita',
        descricao: 'Link de pagamento com PIX, boleto e cartão para cobrar títulos, orçamentos e pedidos, com a baixa pela confirmação do pagamento.',
        flag: [tab('integracao_increazy', 'ATIVOECOMMERCE')], tela: 'param/integracoes/xkey-pagamentos', icone: 'fa-link',
        caminhoDesktop: MENU + 'Recebimentos > MaestriaTech Pagamentos', permissoes: ['1014.01', '315.01'],
    },
    informativa('pagarme', 'Pagar.me', 'pagamentos', 'Concilia os recebimentos do Pagar.me: baixa os títulos das vendas e lança tarifas e taxas de antecipação.', '#65a300', 'conta',
        'Conciliação marketplace', { flag: [tab('integracao_pagarme')], tela: 'financial/marketplace_reconciliation?contas=1', icone: 'fa-credit-card' }),
    informativa('mercadopago', 'Mercado Pago', 'pagamentos', 'Concilia as liberações do Mercado Pago: baixa os títulos das vendas e lança tarifas, estornos e saques.', '#00b1ea', 'conta',
        'Conciliação marketplace', { flag: [tab('integracao_mercadopago')], tela: 'financial/marketplace_reconciliation?contas=1', icone: 'fa-credit-card' }),
    desktop('rtsolution', 'RT Solution', 'pagamentos', 'Integração RT Solution.', '#546e7a', [tab('integracao_rtsolution')], MENU + 'RF Solution'),
    informativa('cobranca_bancos', 'Cobrança e Pix por banco', 'pagamentos', 'Boletos e Pix registrados direto no banco, por tipo de recebimento.', '#2e7d32', 'conta',
        'Financeiro > Tipo de Pag./Receb.', { tela: 'financial/receipt_type', icone: 'fa-university' }),
    informativa('open_finance', 'Open Finance', 'pagamentos', 'Extratos das contas bancárias importados automaticamente.', '#00695c', 'conta',
        'Financeiro > Contas Movimento', { tela: 'financial/movement_accounts', icone: 'fa-exchange-alt' }),

    // Logística e fretes
    {
        chave: 'correios', nome: 'Correios', bloco: 'logistica', logo: 'correios', cor: '#00416b', nivel: 'empresa', web: 'refeita',
        descricao: 'Etiqueta dos Correios direto do faturamento: pré-postagem, rastreio, declaração de conteúdo e contrato próprio do cliente.',
        // Marcada sem o acesso não conta como ligada (a opção vem marcada em muitas bases que não usam)
        flag: [emp('CORREIO_ATIVO', [1], ['ID_CORREIO_API', 'SENHA_CORREIO_API', 'CORREIO_NUMERO_CARTAO_POSTAGEM'])], tela: 'param/integracoes/correios', icone: 'fa-box',
        caminhoDesktop: CADASTRO + 'Correios', permissoes: ['1014.01', '315.01'],
    },
    desktop('vipp', 'ViPP', 'logistica', 'Postagens pelo ViPP (Visual Postagem).', '#f39200', [tab('integracao_vipp', 'ATIVA'), emp('INTEGRACAO_VIPP_ATIVA')], MENU + 'ViPP'),
    desktop('intelipost', 'Intelipost', 'logistica', 'Cotação de frete e gestão de entregas Intelipost.', '#ff4f00', [tab('integracao_intelipost')], MENU + 'Intelipost'),
    desktop('frenet', 'Frenet', 'logistica', 'Cotação de frete em várias transportadoras.', '#00c389', [tab('integracao_frenet')], MENU + 'Frenet'),
    {
        chave: 'datafrete', nome: 'Datafrete', bloco: 'logistica', logo: 'datafrete', cor: '#004d99', nivel: 'empresa', web: 'refeita',
        descricao: 'Cotação de frete no orçamento e no pedido: compara as transportadoras ligadas à Datafrete e preenche a transportadora, o valor e a previsão de entrega.',
        flag: [tab('integracao_datafrete')], tela: 'param/integracoes/datafrete', icone: 'fa-truck',
        caminhoDesktop: MENU + 'Datafrete', permissoes: ['1014.01', '315.01'],
    },
    desktop('loggi', 'Loggi', 'logistica', 'Coletas e entregas pela Loggi.', '#00baff', [tab('integracao_loggi')], MENU + 'Loggi'),
    desktop('ssw', 'SSW', 'logistica', 'Sistema de transportadoras SSW: cotação e rastreio.', '#003a70', [tab('integracao_ssw')], MENU + 'SSW'),
    desktop('estoca', 'Estoca', 'logistica', 'Armazém e fulfillment Estoca.', '#5b2c83', [tab('integracao_estoca')], MENU + 'Estoca'),
    desktop('totalexpress', 'Total Express', 'logistica', 'Entregas pela Total Express.', '#e30613', [emp('INTEGRACAO_TEX_ATIVA')], CADASTRO + 'Total Express'),

    // Fiscal e contábil
    {
        chave: 'qive', nome: 'Qive', bloco: 'fiscal', logo: 'qive', cor: '#5b2be0', nivel: 'empresa', web: 'refeita',
        descricao: 'Captura das notas fiscais, notas de serviço e conhecimentos de transporte emitidos contra a empresa (antiga Arquivei).',
        flag: [tab('integracao_qive')], tela: 'param/integracoes/qive', icone: 'fa-cloud-download-alt',
        caminhoDesktop: MENU + 'Qive', permissoes: ['1014.01', '315.01'],
    },
    desktop('sieg', 'SIEG', 'fiscal', 'Cofre de documentos fiscais SIEG.', '#0a5eb0', [tab('integracao_sieg')], MENU + 'SIEG'),
    desktop('onvio', 'Onvio', 'fiscal', 'Envio de documentos para a contabilidade no Onvio (Thomson Reuters).', '#ff8000', [tab('integracao_onvio')], MENU + 'Onvio/Thomson Reuters'),
    desktop('questor', 'Questor', 'fiscal', 'Envio de lançamentos para a contabilidade no Questor.', '#00529b', [tab('integracao_questor')], MENU + 'Questor'),

    // Mensageria e CRM
    {
        chave: 'xkeychat', nome: 'MaestriaTech Chat', bloco: 'mensageria', logo: 'xkey', cor: '#1f4e79', nivel: 'empresa', web: 'refeita',
        descricao: 'WhatsApp oficial da MaestriaTech: cobranças (manuais e automáticas), boletos, pedidos, links de pagamento e mensagens aos clientes.',
        flag: [tab('integracao_helena')], tela: 'param/integracoes/xkeychat', icone: 'fa-comments',
        caminhoDesktop: MENU + 'MaestriaTech Chat > MaestriaTech Chat Oficial', permissoes: ['1032.01', '1032.02', '1014.01', '315.01'],
    },
    desktop('xkeychat_v2', 'MaestriaTech Chat V2', 'mensageria', 'Versão 2 do MaestriaTech Chat (anterior ao oficial).', '#1f4e79', [tab('integracao_xkeychat_v2')], MENU + 'MaestriaTech Chat > MaestriaTech Chat V2',
        { logo: 'xkey', web: 'descontinuada', aviso: 'O MaestriaTech Chat V2 foi descontinuado: as mensagens passam a ser enviadas pelo MaestriaTech Chat (WhatsApp oficial). Não há migração automática; fale com o suporte da MaestriaTech para passar a empresa para o MaestriaTech Chat.' }),
    desktop('xkeychat_v1', 'MaestriaTech Chat v1', 'mensageria', 'Primeira versão do MaestriaTech Chat.', '#1f4e79', [tab('integracao_xkeychat')], MENU + 'MaestriaTech Chat > MaestriaTech Chat',
        { logo: 'xkey', web: 'descontinuada', aviso: 'O MaestriaTech Chat v1 foi descontinuado: as mensagens passam a ser enviadas pelo MaestriaTech Chat (WhatsApp oficial). Não há migração automática; fale com o suporte da MaestriaTech para passar a empresa para o MaestriaTech Chat.' }),
    {
        chave: 'google_agenda', nome: 'Google Agenda', bloco: 'mensageria', logo: 'google_agenda', cor: '#1a73e8', nivel: 'empresa', web: 'refeita',
        descricao: 'Agenda de cada colaborador ligada ao Google Agenda: os compromissos do MaestriaTech vão para o Google e os horários ocupados no Google aparecem no MaestriaTech e no link de agendamento.',
        flag: [], tela: 'general/agenda', icone: 'fa-calendar-alt', permissoes: ['578.01'],
    },
    desktop('mktzap', 'MKTZAP', 'mensageria', 'Atendimento e campanhas pelo WhatsApp com a MKTZAP.', '#25d366', [tab('integracao_mktzap', 'INTEGRACAO_ATIVA')], MENU + 'MKTZAP'),
    desktop('rdstation', 'RD Station', 'mensageria', 'Leads e oportunidades no RD Station.', '#00c4cc', [tab('integracao_rdstation', 'INTEGRACAO_ATIVA')], MENU + 'RDStation'),
    desktop('bonifiq', 'BonifiQ', 'mensageria', 'Programa de fidelidade e cashback BonifiQ.', '#7b2ff7', [tab('integracao_bonifiq')], MENU + 'BonifiQ'),
    informativa('servidor_whatsapp', 'Servidor de WhatsApp', 'mensageria', 'Servidor de arquivos do envio antigo de WhatsApp do MaestriaTech desktop. O MaestriaTech não usa.', '#25d366', 'sistema',
        'MaestriaTech desktop', { logo: 'whatsapp', caminhoDesktop: 'Só no MaestriaTech desktop, configurado pelo suporte da MaestriaTech. No MaestriaTech, as mensagens saem pelo MaestriaTech Chat.', icone: 'fa-server' }),
    informativa('email_smtp', 'E-mail (SMTP)', 'mensageria', 'Servidor de e-mail usado para enviar notas, boletos e avisos.', '#546e7a', 'sistema',
        'MaestriaTech desktop', { caminhoDesktop: 'MaestriaTech desktop: Supervisor > Cadastro/parâmetros de empresas > Alterar a empresa > aba Parâmetros > Envio de e-mails', icone: 'fa-envelope' }),

    // ERP, WMS e automação
    desktop('protheuswms', 'Protheus WMS', 'erp', 'Integração com o WMS do Protheus (TOTVS).', '#00a1e0', [tab('integracao_protheuswms')], MENU + 'Protheus WMS'),
    desktop('corpem', 'CorpEM', 'erp', 'Armazém CorpEM: notas, separação e estoque.', '#1565c0', [tab('integracao_corpem')], MENU + 'Wapstore/CorpEM'),
    desktop('coletorpro', 'Coletor Pró', 'erp', 'Coletores de dados para inventário e conferência.', '#ef6c00', [tab('integracao_coletorpro')], MENU + 'Coletor Pró'),
    desktop('poscontrole', 'MaestriaTech PDV', 'erp', 'Frente de caixa da MaestriaTech ligada ao SAX.', '#1f4e79', [tab('integracao_poscontrole')], MENU + 'MaestriaTech PDV', { logo: 'xkey' }),
    {
        chave: 'balanca', nome: 'Balanças', bloco: 'erp', logo: 'balanca', cor: '#607d8b', nivel: 'empresa', web: 'refeita',
        descricao: 'Carga de produtos e preços para balanças etiquetadoras (Filizola, Toledo, Urano e Ramuza), gravada na pasta da balança pelo MaestriaTech Balança.',
        flag: [tab('balancas', 'INTEGRACAO_ATIVA', ['S'], 'FILIAL')], tela: 'param/integracoes/balanca', icone: 'fa-weight',
        caminhoDesktop: MENU + 'Balança', permissoes: ['1014.01', '315.01', '433.91'],
    },
    {
        chave: 'nextop', nome: 'Nextop', bloco: 'erp', logo: 'nextop', cor: '#3949ab', nivel: 'empresa', web: 'refeita',
        descricao: 'Monitoramento do caixa junto com as câmeras: o MaestriaTech PDV e a separação de pedidos mandam à Nextop os itens, os pagamentos e o caixa.',
        flag: [tab('integracao_nextop')], tela: 'param/integracoes/nextop', icone: 'fa-video-camera',
        caminhoDesktop: MENU + 'Nextop', permissoes: ['1014.01', '315.01'],
    },
    {
        chave: 'projuris', nome: 'ProJuris', bloco: 'erp', logo: 'projuris', cor: '#283593', nivel: 'empresa', web: 'refeita',
        descricao: 'Traz do sistema jurídico ProJuris os clientes, as unidades e os títulos a receber e devolve a ele as baixas e os estornos.',
        flag: [tab('integracao_projuris', 'INTEGRACAO_ATIVA')], tela: 'param/integracoes/projuris', icone: 'fa-balance-scale',
        caminhoDesktop: MENU + 'ProJuris', permissoes: ['1014.01', '315.01', '433.106', '433.107', '433.108', '433.112'],
    },
    informativa('api_sax', 'MaestriaTech API', 'erp', 'Acesso de outros sistemas ao MaestriaTech pela API, com token próprio.', '#1f4e79', 'sistema',
        'servidor da MaestriaTech', { logo: 'xkey', caminhoDesktop: 'Liberado pelo suporte da MaestriaTech (token de acesso por sistema).', icone: 'fa-key' }),

    // Assinatura eletrônica
    desktop('assinatura_xkey', 'MaestriaTech Assinatura', 'assinatura', 'Assinatura eletrônica de contratos e documentos da Xkey.', '#1f4e79', [tab('integracao_assinaturaeletronica')],
        MENU + 'Assinatura Eletrônica > MaestriaTech Assinatura Eletronica', { logo: 'xkey' }),
    {
        chave: 'd4sign', nome: 'D4Sign', bloco: 'assinatura', logo: 'd4sign', cor: '#0057ff', nivel: 'empresa', web: 'refeita',
        descricao: 'Assinatura eletrônica pela D4Sign de contratos, orçamentos e pedidos de venda, com cofre e pasta, acompanhamento e troca de status.',
        flag: [tab('integracao_assinaturaeletronicad4sign')], tela: 'param/integracoes/d4sign', icone: 'fa-signature',
        caminhoDesktop: MENU + 'Assinatura Eletrônica > D4Sign', permissoes: ['1014.01', '315.01'],
    },
    desktop('zapsign', 'ZapSign', 'assinatura', 'Assinatura eletrônica pela ZapSign.', '#3b5bfd', [tab('integracao_zapsignassinaturaeletronica')],
        null, { aviso: 'A ZapSign ainda é configurada pelo suporte da MaestriaTech (não há tela no MaestriaTech desktop) e será refeita no MaestriaTech em breve.' }),
];

const POR_CHAVE = new Map(INTEGRACOES.map((i) => [i.chave, i]));
const obter = (chave) => POR_CHAVE.get(String(chave || '')) || null;
const refeitas = () => INTEGRACOES.filter((i) => i.web === 'refeita');

const P = () => bancoEmpresa.prefixo();

// Tabelas e colunas existentes, por empresa (uma consulta ao information_schema a cada 10 minutos)
const cacheEstrutura = bancoEmpresa.porEmpresa(() => ({ em: 0, colunas: null }));
async function estrutura() {
    const c = cacheEstrutura();
    if (c.colunas && Date.now() - c.em < 10 * 60 * 1000) return c.colunas;
    const linhas = await principal.query(`SELECT TABLE_NAME t, COLUMN_NAME c FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = :banco AND (TABLE_NAME LIKE 'integracao\\_%' OR TABLE_NAME = 'empresas')`,
    { type: QueryTypes.SELECT, replacements: { banco: `${P()}_principal` } });
    const mapa = new Map();
    linhas.forEach((l) => { if (!mapa.has(l.t)) mapa.set(l.t, new Set()); mapa.get(l.t).add(l.c); });
    c.colunas = mapa;
    c.em = Date.now();
    return mapa;
}

/** A tabela integracao_empresa já foi criada (script_integracao_empresa.sql)? */
async function temRegistro() {
    return (await estrutura()).has('integracao_empresa');
}
/** Esquece a estrutura guardada (ex.: logo depois de aplicar o script). */
const renovarEstrutura = () => { cacheEstrutura().colunas = null; };

const literal = (v) => (typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);

/**
 * Integrações ligadas no desktop, por empresa: Map<empresaId, Set<chave>>.
 * Uma só consulta (UNION ALL), só com as tabelas/colunas que existem no banco.
 * @param {number[]|null} empresas   null = todas
 * @param {string[]|null} chaves     null = todas do catálogo
 */
async function ligadas(empresas = null, chaves = null) {
    const cols = await estrutura();
    const filtroEmpresas = (coluna) => (empresas ? ` AND ${coluna} IN (${empresas.length ? empresas.map(Number).join(',') : '-1'})` : '');
    const partes = [];
    const deEmpresas = [];
    for (const i of INTEGRACOES) {
        if (chaves && !chaves.includes(i.chave)) continue;
        for (const f of i.flag || []) {
            if (f.empresas) {
                if (cols.get('empresas') && [f.empresas, ...(f.preenchidas || [])].every((c) => cols.get('empresas').has(c))) deEmpresas.push([i.chave, f]);
                continue;
            }
            const t = cols.get(f.tabela);
            if (!t || !t.has(f.coluna) || !t.has(f.empresa)) continue;
            partes.push(`SELECT ${literal(i.chave)} chave, \`${f.empresa}\` empresa FROM \`${P()}_principal\`.\`${f.tabela}\`
                WHERE \`${f.coluna}\` IN (${f.valores.map(literal).join(',')})${filtroEmpresas(`\`${f.empresa}\``)}`);
        }
    }
    for (const [chave, f] of deEmpresas) {
        partes.push(`SELECT ${literal(chave)} chave, FILIAL empresa FROM \`${P()}_principal\`.empresas
            WHERE \`${f.empresas}\` IN (${f.valores.map(literal).join(',')})${(f.preenchidas || []).map((c) => ` AND TRIM(IFNULL(\`${c}\`, '')) <> ''`).join('')}${filtroEmpresas('FILIAL')}`);
    }
    const mapa = new Map();
    if (!partes.length) return mapa;
    const linhas = await principal.query(partes.join('\nUNION ALL\n'), { type: QueryTypes.SELECT });
    for (const l of linhas) {
        const e = Number(l.empresa);
        if (!mapa.has(e)) mapa.set(e, new Set());
        mapa.get(e).add(l.chave);
    }
    return mapa;
}

/** Ativações registradas na Loja (integracao_empresa.ATIVO = 'S'): Map<empresaId, Set<chave>>. Sem a tabela, vazio. */
async function registradas(empresas = null) {
    const mapa = new Map();
    if (!(await temRegistro())) return mapa;
    const filtro = empresas ? ` AND EMPRESA_ID IN (${empresas.length ? empresas.map(Number).join(',') : '-1'})` : '';
    const linhas = await principal.query(`SELECT EMPRESA_ID empresa, INTEGRACAO chave FROM ${P()}_principal.integracao_empresa WHERE ATIVO = 'S'${filtro}`,
        { type: QueryTypes.SELECT });
    for (const l of linhas) {
        const e = Number(l.empresa);
        if (!mapa.has(e)) mapa.set(e, new Set());
        mapa.get(e).add(l.chave);
    }
    return mapa;
}

module.exports = { BLOCOS, INTEGRACOES, obter, refeitas, ligadas, registradas, temRegistro, renovarEstrutura };
