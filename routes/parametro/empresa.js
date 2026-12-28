var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var empresa = require("../../controllers/parametro/empresa");
var integracaoConciliadora = require("../../controllers/parametro/integracao_conciliadora");
var integracaoProjuris = require("../../controllers/parametro/integracao_projuris");
var integracaoBalanca = require("../../controllers/parametro/integracao_balanca");
var integracaoD4sign = require("../../controllers/parametro/integracao_d4sign");
var integracaoDatafrete = require("../../controllers/parametro/integracao_datafrete");
var integracaoCorreios = require("../../controllers/parametro/integracao_correios");
var integracaoQive = require("../../controllers/parametro/integracao_qive");
var integracaoNextop = require("../../controllers/parametro/integracao_nextop");
var integracaoXkeyPagamentos = require("../../controllers/parametro/integracao_xkey_pagamentos");
var integracaoBbpay = require("../../controllers/parametro/integracao_bbpay");

/* GET empresas (formato antigo: selects de empresa das telas, PDFs e aplicativo — não muda) */
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Empresas liberadas ao usuário (Liberação de filial; supervisor e acesso restrito veem todas) e ao token da API. Senhas nunca são devolvidas.' */
	empresa.index(req, res);
});

/* Tela Parâmetros > Empresas */
router.get('/lista', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Listagem da tela (315.01): texto, situacao (A/I), estado, cidade, regime (S/SE/N), avancado (JSON), colunas=a,b, somente_total=1, ordem, offset, limit.' */
	empresa.lista(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Catálogo do filtro avançado da listagem de empresas (sem segredos).' */
	empresa.filtros(req, res);
});
router.get('/:id/cadastro', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Dados do formulário (315.01). Senhas só como *_configurado; logos só como *_configurada.' */
	empresa.cadastro(req, res);
});
router.get('/:id/resumo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Prévia da listagem: identificação, certificado, faturamento do mês (033.01), receber (102.01), pagar (115.01), usuários, séries, transações e integrações ativas (só nomes).' */
	empresa.resumo(req, res);
});
router.get('/:id/integracoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas'] */
	empresa.integracoes(req, res);
});
router.get('/:id/usuarios', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas'] */
	empresa.usuarios(req, res);
});
router.get('/:id/series_transacoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas'] */
	empresa.seriesTransacoes(req, res);
});
router.get('/:id/aliquota_simples', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas'] */
	empresa.aliquotasSimples(req, res);
});
router.post('/:id/aliquota_simples', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Inclui a alíquota do Simples do mês atual ou do anterior (mes: &quot;anterior&quot;), permissão 315.03.' */
	empresa.incluirAliquotaSimples(req, res);
});
router.delete('/:id/aliquota_simples/:aliquota', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas'] */
	empresa.excluirAliquotaSimples(req, res);
});

/* GET logo da empresa (gravada pelo SAX desktop); ?tipo=logomarca|logonfe para uma delas */
router.get('/:id/logo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Retorna a logo da empresa em base64 (campo LOGOMARCA; na falta dela, LOGONFE). Responde 204 quando a empresa não tem logo.' */
	empresa.logo(req, res);
});

/* Integração com o ProJuris (Parâmetros e Configurações > Integrações > ProJuris) */
router.get('/:id/integracao_projuris', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Configuração da integração com o ProJuris (tabela integracao_projuris do SAX desktop), com as contagens (fila, títulos com erro, diferenças) e a última execução de cada rotina. Client ID, client secret, usuário e senha nunca são devolvidos: só se estão configurados. Permissão 1014.01 (ou 315.01).' */
	integracaoProjuris.obter(req, res);
});
router.put('/:id/integracao_projuris', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Grava a integração com o ProJuris (1014.03 ou 315.03). Corpo: ativo (S/N), automatica (S/N, integração automática do desktop), client_id, client_secret, usuario, senha (vazios mantêm os atuais; trocar o acesso apaga o token). Para ligar, o acesso precisa estar completo (422).' */
	integracaoProjuris.salvar(req, res);
});
router.post('/:id/integracao_projuris/testar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Testa o acesso ao ProJuris (1014.06 ou 315.03): autentica e consulta usuários e contas. Campos do corpo (client_id, client_secret, usuario, senha) substituem os gravados no teste, sem gravar.' */
	integracaoProjuris.testar(req, res);
});
router.post('/:id/integracao_projuris/sincronizar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Sincroniza agora, em segundo plano (202; aviso no sino ao terminar). Corpo: tipos (UNIDADES, CLIENTES, TITULOS, CONFERENCIA), de/ate (AAAA-MM-DD, emissão no ProJuris; sem eles, desde a última passada). Clientes: 433.106; os demais: 433.107.' */
	integracaoProjuris.sincronizar(req, res);
});

/* Integração com as balanças (Parâmetros e Configurações > Integrações > Balanças): carga de produtos */
router.get('/:id/integracao_balanca', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Balanças etiquetadoras da empresa (tabela balancas do SAX desktop): modelo (código do desktop, 0 Filizola a 9 Toledo MGV5 Ver1), pasta onde a carga é gravada, se está ativa e quantos produtos tem; e se a integração está ligada (ativo). Traz a lista de modelos. Permissão 1014.01 (ou 315.01).' */
	integracaoBalanca.obter(req, res);
});
router.put('/:id/integracao_balanca', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Grava a integração com as balanças (1014.03 ou 315.03). Corpo: ativo (S/N) e balancas [{ id (vazio = nova), modelo, caminho, ativa (S/N) }], um modelo por empresa. Balança fora da lista é excluída; com produtos vinculados responde 409 (inative). Para ligar, ao menos uma balança ativa (422).' */
	integracaoBalanca.salvar(req, res);
});

/* Integração com a D4Sign (Parâmetros e Configurações > Integrações > D4Sign; assinatura eletrônica) */
router.get('/:id/integracao_d4sign', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Configuração da assinatura eletrônica pela D4Sign da empresa (tabela integracao_assinaturaeletronicad4sign do SAX desktop): ativo, ambiente (producao, sandbox ou outro) e url, salva_contrato, altera_status, status_solicitacao e status_concluida (com os nomes), cofre_padrao e pasta_padrao. Token e chave nunca são devolvidos: só possui_token e possui_chave. colunas_web diz se a base já tem as colunas do SAX Web. Permissão 1014.01 (ou 315.01).' */
	integracaoD4sign.obter(req, res);
});
router.put('/:id/integracao_d4sign', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Grava a integração com a D4Sign (1014.03 ou 315.03). Corpo: ativo (S/N), ambiente (producao, sandbox, outro + url), token e chave (vazios mantêm os atuais), salva_contrato (S/N), altera_status (S/N), status_solicitacao e status_concluida (códigos de status; sem altera_status ficam zerados, como o desktop), cofre_padrao e pasta_padrao (uuid). Para ligar, o token precisa estar informado; status inexistente responde 422. Com auditoria.' */
	integracaoD4sign.salvar(req, res);
});
router.post('/:id/integracao_d4sign/testar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Testa o acesso à D4Sign (1014.06 ou 315.03): lista os cofres da conta { ok, cofres: [{ uuid, nome }] } ou { ok: false, motivo }. ambiente/url, token e chave do corpo substituem os gravados no teste, sem gravar.' */
	integracaoD4sign.testar(req, res);
});
router.post('/:id/integracao_d4sign/pastas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Pastas de um cofre da D4Sign { cofre } → { pastas: [{ uuid, nome }] }, para escolher a pasta padrão (1014.06 ou 315.03). Acesso como no teste.' */
	integracaoD4sign.pastas(req, res);
});

/* Integração com a Conciliadora (Parâmetros e Configurações > Integrações > Conciliadora) */
router.get('/:id/integracao_conciliadora', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Configuração da integração com a Conciliadora (tabela integracao_conciliadora do SAX desktop). Token e senha nunca são devolvidos: vêm só acesso_configurado e acesso_envio_configurado.' */
	integracaoConciliadora.obter(req, res);
});
router.put('/:id/integracao_conciliadora', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = `Grava a integração com a Conciliadora (permissão 1014.03 ou, na transição, 315.03). Corpo: ativo (S/N), url, token, senha, id_empresa (RefoId, só números), estabelecimento, id_empresa_pix e estabelecimento_pix (juntos), valor_margem (≥ 0).<br>
	   Token e senha vazios mantêm os atuais. Responde 422 com a lista dos campos a revisar.` */
	integracaoConciliadora.salvar(req, res);
});
router.post('/:id/integracao_conciliadora/testar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Testa a conexão com a Conciliadora (permissão 1014.06 ou, na transição, 315.03), só com consultas: meios de captura e pagamentos dos últimos 7 dias. Campos do corpo (url, token, id_empresa, estabelecimento, id_empresa_pix, estabelecimento_pix) substituem os gravados no teste.' */
	integracaoConciliadora.testar(req, res);
});
router.get('/:id/integracao_conciliadora/prontidao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'O que falta configurar para conciliar os cartões da empresa: integração, contas de taxa e antecipação nas contas movimento e produto/meio de captura nos cartões.' */
	integracaoConciliadora.prontidao(req, res);
});
router.get('/:id/integracao_conciliadora/produtos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Produtos da Conciliadora (GET /Produtos), para o cadastro do cartão. Guardados por 10 minutos.' */
	integracaoConciliadora.produtos(req, res);
});
router.get('/:id/integracao_conciliadora/meios_captura', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Meios de captura da Conciliadora (GET /MeiosCaptura), para o cadastro do cartão. Guardados por 10 minutos.' */
	integracaoConciliadora.meiosCaptura(req, res);
});

/* Integração com a Datafrete (Parâmetros e Configurações > Integrações > Datafrete) */
router.get('/:id/integracao_datafrete', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Configuração da cotação de fretes Datafrete da empresa (tabela integracao_datafrete do SAX desktop; 1014.01 ou 315.01). O token nunca é devolvido: vem só acesso_configurado.' */
	integracaoDatafrete.obter(req, res);
});
router.put('/:id/integracao_datafrete', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = `Grava a integração com a Datafrete (1014.03 ou, na transição, 315.03). Corpo: ativo (S/N), url, token, sku (CODIGO, IDENTIFICACAO_1, IDENTIFICACAO_2), ordem (MENOR_VALOR, MENOR_PRAZO), unidade (CENTIMETRO, METRO), largura, altura e comprimento (códigos das características).<br>
	   Token vazio mantém o atual. Para ligar: URL, token e as três características. Responde 422 com a lista dos campos a revisar.` */
	integracaoDatafrete.salvar(req, res);
});
router.post('/:id/integracao_datafrete/testar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Testa a Datafrete (1014.06 ou, na transição, 315.03) simulando o frete de uma caixa de 1 kg da empresa para o próprio CEP. Não grava nada. Campos do corpo (url, token, ordem) substituem os gravados no teste. Responde { ok, opcoes, transportadoras } ou { ok: false, motivo }.' */
	integracaoDatafrete.testar(req, res);
});

/* Integração com os Correios (Parâmetros e Configurações > Integrações > Correios) */
router.get('/:id/integracao_correios', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Configuração dos Correios da empresa: acesso, remetente, transportadoras ligadas a serviços, embalagens e opções (1014.01 ou 315.01). A senha nunca é devolvida: vem só <code>acesso_configurado</code>. <code>avisos</code> traz o que ainda falta para a etiqueta sair.' */
	integracaoCorreios.obter(req, res);
});
router.put('/:id/integracao_correios', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = `Grava a integração com os Correios (1014.03 ou, na transição, 315.03). Senha vazia mantém a atual; campo que não vem também. <code>transportadoras</code> e <code>embalagens</code>, quando vêm, são a lista completa (o que não está nela é retirado).<br>
	   Para ligar: usuário, senha e cartão de postagem. Só uma embalagem pode ser a padrão. Responde 422 com a lista dos campos a revisar.`
	   #swagger.parameters['body'] = { in: 'body', required: true, schema: { ativo: 'S', usuario: 'usuario', senha: '', cartao: '0000000001', contrato: '9900000001', remetente: { nome: 'Nome', cep: '87013000', logradouro: 'Rua', numero: '10', complemento: '', bairro: 'Centro', cidade: 'Cidade', uf: 'PR' }, plp_automatica: 'N', informar_diametro: 'N', transportadoras: [{ transportadora: 1, servico: '03298', adicional: '000', declarar: 'N' }], embalagens: [{ tipo: '002', altura: 16, largura: 24, comprimento: 32, diametro: 0, padrao: 'S' }] } } */
	integracaoCorreios.salvar(req, res);
});
router.post('/:id/integracao_correios/testar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Testa o acesso aos Correios (1014.06 ou, na transição, 315.03): só pede o token, sem criar etiqueta nem gravar. Os campos do corpo (usuario, senha, cartao) substituem os gravados no teste. Responde { ok, validade } ou { ok: false, motivo }.' */
	integracaoCorreios.testar(req, res);
});
router.post('/:id/integracao_correios/servicos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Serviços do cartão de postagem no contrato da empresa, lidos dos Correios (1014.06 ou, na transição, 315.03). Não grava nada. Os campos do corpo (usuario, senha, cartao, contrato) substituem os gravados. Responde { ok, servicos: [{ codigo, descricao }] } ou { ok: false, motivo }.' */
	integracaoCorreios.servicos(req, res);
});

/* Integração com o XKEY Pagamentos (Parâmetros e Configurações > Integrações > XKEY Pagamentos) */
router.get('/:id/integracao_xkey_pagamentos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Configuração do XKEY Pagamentos (links de pagamento) da empresa: tabela integracao_increazy do SAX desktop. Token e hash nunca são devolvidos: vêm só token_configurado e hash_configurado. Traz também as cartas de cobrança de WhatsApp da empresa (com tem_link = o texto traz o link) e os tipos de recebimento marcados para o link. Permissão 1014.01 (ou 315.01).' */
	integracaoXkeyPagamentos.obter(req, res);
});
router.put('/:id/integracao_xkey_pagamentos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = `Grava a integração com o XKEY Pagamentos (1014.03 ou, na transição, 315.03). Corpo: ativo (S/N), url (https), token, hash, carta (modelo de WhatsApp da empresa) e, para o título gerado pelo pagamento de um orçamento, tipo (tipo de recebimento antecipado), plano, centro, projeto e atividade.<br>
	   Token e hash vazios mantêm os atuais. Para ligar: URL, token e hash. Responde 422 com a lista dos campos a revisar.` */
	integracaoXkeyPagamentos.salvar(req, res);
});
router.post('/:id/integracao_xkey_pagamentos/testar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Testa o XKEY Pagamentos (1014.06 ou, na transição, 315.03) consultando a lista de links com o hash; não cria nada. O token só é conferido ao gerar um link. url e hash do corpo substituem os gravados; com url diferente da gravada, o hash precisa vir no corpo. Responde { ok, links } ou { ok: false, motivo }.' */
	integracaoXkeyPagamentos.testar(req, res);
});

/* Integração com o BB Pay (Parâmetros e Configurações > Integrações > BB Pay) */
router.get('/:id/integracao_bbpay', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Configuração do BB Pay (link de pagamento do Banco do Brasil) da empresa: tabela integracao_bbpay do SAX desktop. As credenciais e o certificado nunca são devolvidos: vêm só app_key_configurada, client_id_configurado, segredo_configurado e o titular, o CNPJ e a validade do certificado. Traz também as cartas de cobrança de WhatsApp da empresa, os tipos de recebimento marcados para o BB Pay e os escopos disponíveis. Permissão 1014.01 (ou 315.01).' */
	integracaoBbpay.obter(req, res);
});
router.put('/:id/integracao_bbpay', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = `Grava a integração com o BB Pay (1014.03 ou, na transição, 315.03). Corpo: ativo (S/N), url_token e url (https), app_key, client_id, client_secret, escopos (lista), carta (modelo de WhatsApp da empresa) e certificado_crt com certificado_key (os dois arquivos juntos, em base64 ou texto PEM; ficam cifrados).<br>
	   Credencial vazia e certificado não enviado mantêm os atuais. Para ligar: as duas URLs, as três credenciais, os escopos de solicitações e o certificado. Responde 422 com a lista dos campos a revisar.` */
	integracaoBbpay.salvar(req, res);
});
router.post('/:id/integracao_bbpay/testar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Testa o BB Pay (1014.06 ou, na transição, 315.03) pedindo um token ao banco; não cria nada. A App Key, o convênio e o certificado só são conferidos ao gerar um link. url_token, client_id, client_secret e escopos do corpo substituem os gravados; com url_token diferente da gravada, as credenciais precisam vir no corpo. Responde { ok } ou { ok: false, motivo }.' */
	integracaoBbpay.testar(req, res);
});

/* Integração com a Qive (Parâmetros e Configurações > Integrações > Qive) */
router.get('/:id/integracao_qive', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Configuração da Qive (captura de notas fiscais) da empresa: tabela integracao_qive do SAX desktop (1014.01 ou 315.01). O API ID e a API KEY nunca são devolvidos: vêm só api_id_configurado e chave_configurada.' */
	integracaoQive.obter(req, res);
});
router.put('/:id/integracao_qive', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = `Grava a integração com a Qive (1014.03 ou, na transição, 315.03). Corpo: ativo (S/N), homologacao (S/N), api_id e api_key.<br>
	   API ID ou API KEY vazios mantêm os atuais. Para ligar, os dois são obrigatórios. Responde 422 com a lista dos campos a revisar e 409 quando a busca de documentos recebidos na SEFAZ da empresa é feita pelo SAX Web (duas buscas no mesmo CNPJ causam o bloqueio 656).` */
	integracaoQive.salvar(req, res);
});
router.post('/:id/integracao_qive/testar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Testa a Qive (1014.06 ou, na transição, 315.03) com uma consulta de uma nota recebida hoje. Não grava nada. Campos do corpo (homologacao, api_id, api_key) substituem os gravados no teste. Responde { ok, ambiente } ou { ok: false, motivo }.' */
	integracaoQive.testar(req, res);
});

/* Integração com a Nextop (Parâmetros e Configurações > Integrações > Nextop) */
router.get('/:id/integracao_nextop', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Configuração da Nextop (monitoramento do caixa) da empresa: tabela integracao_nextop do SAX desktop, mais as estações do SAX PDV com o caixa da Nextop de cada uma e os tipos de recebimento com a espécie da Nextop. Permissão 1014.01 (ou 315.01).' */
	integracaoNextop.obter(req, res);
});
router.put('/:id/integracao_nextop', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Grava a configuração da Nextop da empresa (permissão 1014.03 ou, na transição, 315.03). Corpo: ativo (S/N), servidor (IP ou nome, sem porta), porta (1 a 65535), integrar_pedido (S/N) e caixa_pedido (1 a 999, obrigatório para integrar a separação de pedidos). Responde 422 com a lista dos campos a revisar.' */
	integracaoNextop.salvar(req, res);
});

/* GET empresa (com setor_padrao_pedido e setores_empresa: setor de estoque dos pedidos, como o desktop) */
router.get('/:id', verificarjwt, (req, res) => {
	empresa.read(req, res);
});

/* PUT empresa: 315.03, lista branca de campos; CNPJ não muda (suporte) e situação só supervisor */
router.put('/:id', verificarjwt, (req, res) => {
	empresa.update(req, res);
});

/* POST empresa/:id/email_teste: e-mail de teste da conta de orçamentos ou de notas com o que está na tela (315.03) */
router.post('/:id/email_teste', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros'] */
	/* #swagger.description = `Manda um e-mail de teste <code>{ conta: orcamento|nfe, para, email, nome, host, porta, usuario, senha, autenticar, tls, tls_tipo }</code> com os dados da tela, sem gravar (campo ausente = o gravado; senha em branco = a gravada). Exige 315.03; 502 com a resposta do servidor de e-mail se falhar.` */
	empresa.emailTeste(req, res);
});

/* POST empresa: bloqueado no SAX Web (criação pelo suporte / SAX desktop) */
router.post('/', verificarjwt, (req, res) => {
	empresa.create(req, res);
});

/* DELETE empresa: 315.04; em uso (inclusive integrações) → 409 e nenhuma é excluída */
router.delete('/:id', verificarjwt, async (req, res) => {
	empresa.delete(req, res);
});

module.exports = router;
