const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const xkeychat = require('../../controllers/integracao/xkeychat');
const cobranca = require('../../controllers/integracao/xkeychat_cobranca');

/* XKEYchat (WhatsApp oficial da Xkey): configuração por empresa, fila e histórico dos envios, mensagens para clientes e
   cobrança automática. Permissão 1032 - XKEYchat. Ver docs/xkeychat/README.md. */

router.get('/ativo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Se a empresa (empresa=) tem o XKEYchat ativo e com token: { ativo }. Sem empresa: alguma empresa liberada ao usuário. As telas ligam o envio por WhatsApp com isso.' */
    xkeychat.ativo(req, res);
});

router.get('/empresa/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Configuração do XKEYchat da empresa (o token nunca volta: possui_token), URL do webhook, ambiente (chamadas liberadas, rotina agendada) e contagens da fila. 1032.01/1032.02, 1014.01 ou 315.01.' */
    xkeychat.obter(req, res);
});
router.put('/empresa/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Grava a configuração: { ativo, url, token (vazio mantém), canal (telefone do canal), nome_contato (variáveis »A1 código, »A2 nome, »A3 apelido do cliente; »B1 código, »B2 documento, »B3 histórico do título) }. 1032.02, 1014.03 ou 315.03.' */
    xkeychat.salvar(req, res);
});
router.post('/empresa/:id/testar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Testa o acesso listando os canais (com o token gravado ou o informado em { url, token }). 1032.02.' */
    xkeychat.testar(req, res);
});
router.get('/empresa/:id/cadastros/:tipo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Listas do XKEYchat da empresa: canais, templates (modelos aprovados), equipes, atendentes, chatbots, carteiras. Guardadas por 10 minutos (atualizar=1 busca de novo).' */
    xkeychat.cadastros(req, res);
});

router.get('/envios', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Envios de WhatsApp pelo XKEYchat (fila e histórico). Filtros: situacao (PENDENTE, ENVIANDO, ENVIADO, ENTREGUE, LIDO, FALHA, CANCELADO, BLOQUEADO; vírgula), origem, empresa, cliente, registro_tabela + registro_id, data_inicial, data_final, busca, avancado (JSON), somente_total=1, ordem, offset, limit. 1032.01. Só empresas liberadas.' */
    xkeychat.envios(req, res);
});
router.get('/envios/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Catálogo do filtro avançado dos envios do XKEYchat (campos, opções e filtros prontos).' */
    xkeychat.filtros(req, res);
});
router.post('/envios/reenviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Volta para a fila os envios com falha ou cancelados: { ids }. Tudo ou nada (409 lista os que não podem). 1032.04.' */
    xkeychat.reenviar(req, res);
});
router.post('/envios/cancelar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Cancela os envios ainda na fila: { ids }. Tudo ou nada. 1032.04.' */
    xkeychat.cancelar(req, res);
});
router.get('/envios/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Um envio, com o texto completo e as variáveis do modelo. 1032.01.' */
    xkeychat.envio(req, res);
});
router.post('/envios/:id/situacao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Consulta a situação da mensagem no XKEYchat e atualiza o envio. 1032.01.' */
    xkeychat.situacao(req, res);
});

router.post('/mensagem', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Mensagem para vários clientes (até 500) pelo XKEYchat: { empresa, clientes: [códigos], texto (variáveis {nome}, {apelido}, {primeiro_nome}), modelo: { id, parametros }, anexos: [{ nome, tipo, base64 }] (até 5, 15 MB cada), origem: mensagem | aniversario | reativacao | pedagogico_faltas }. Vai para a fila; cliente com &quot;Não receber mensagens por WhatsApp&quot; fica de fora. 1032.03.' */
    xkeychat.mensagem(req, res);
});

router.get('/cobranca_automatica/:empresa', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Cobrança automática pelo XKEYchat da empresa: ligada no SAX Web, horário, última execução, regras (parametros_cobranca_automatica), modelos de carta e tipos de recebimento. 1032.06 ou 1032.01.' */
    cobranca.obter(req, res);
});
router.put('/cobranca_automatica/:empresa', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Liga/desliga a cobrança automática no SAX Web: { ligada: S|N, hora_inicio, hora_fim }. Ligar deixa as regras de WhatsApp da empresa inativas para o serviço do desktop (a situação de verdade fica em SAXWEB_ATIVO); desligar devolve. 1032.06.' */
    cobranca.configurar(req, res);
});
router.post('/cobranca_automatica/:empresa/regras', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Regra nova: { carta, dias, condicao (ANTES|DEPOIS|VENCIMENTO), parametro (VENCIMENTO|CADASTRO), ativo, anexar_boleto, todos_tipos (S|N|C), tipos, agrupa, dias_uteis, retroativo, atendente, equipe, robo (+ _nome) }. 1032.06.' */
    cobranca.incluirRegra(req, res);
});
router.put('/cobranca_automatica/:empresa/regras/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Altera a regra (mesmo corpo da inclusão). 1032.06.' */
    cobranca.alterarRegra(req, res);
});
router.delete('/cobranca_automatica/:empresa/regras/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Exclui a regra. 1032.06.' */
    cobranca.excluirRegra(req, res);
});
router.post('/cobranca_automatica/:empresa/executar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Integrações']
       #swagger.description = 'Executa a cobrança automática da empresa agora (fora do horário e mesmo que já tenha rodado hoje; títulos já cobrados hoje pela mesma regra ficam de fora). 1032.06.' */
    cobranca.executar(req, res);
});

module.exports = router;
