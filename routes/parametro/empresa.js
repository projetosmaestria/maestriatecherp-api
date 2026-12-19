var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var empresa = require("../../controllers/parametro/empresa");
var integracaoConciliadora = require("../../controllers/parametro/integracao_conciliadora");
var integracaoProjuris = require("../../controllers/parametro/integracao_projuris");
var integracaoDatafrete = require("../../controllers/parametro/integracao_datafrete");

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
