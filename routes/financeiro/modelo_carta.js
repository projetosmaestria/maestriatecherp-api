var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var modelo = require("../../controllers/financeiro/modelo_carta");

/*
 * Financeiro > Modelos de carta de cobrança (desktop: u_cadastroConfiguracaoCartaCobranca). Tabela
 * configuracao_carta_cobranca. Todas as rotas exigem 110.01 (110 - Configurar Carta de Cobrança > Acessar).
 */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Modelos de carta de cobrança das empresas liberadas ao usuário (e-mail HTML, WhatsApp texto e modelos aprovados do XKEYchat), com <code>regras</code> = regras de cobrança automática que usam o modelo. Exige 110.01.<br><br>
        <b>Exemplo</b>: <code>GET /modelo_carta?filial=1&formato=WHATSAPP_TEXT,WHATSAPP_OFICIAL&limit=20</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras na descrição ou no nome do modelo do XKEYchat, ou o código.' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa.' } */
    /* #swagger.parameters['formato'] = { in: 'query', type: 'string', description: 'EMAIL_HTML, WHATSAPP_TEXT, WHATSAPP_OFICIAL, WHATSAPP_MODELO_MENSAGEM (vários separados por vírgula).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /modelo_carta/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas da grid escolhidas pelo usuário.' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;descricao&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.' } */
    modelo.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores, opções das listas e filtros prontos do filtro avançado dos modelos de carta de cobrança.` */
    modelo.filtros(req, res);
});

router.get('/variaveis', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Variáveis (marcadores) da carta de cobrança, por grupo, como no SAX desktop (»C1[000], »»[LOOPVENCIDAS]...), e os formatos e anexos.` */
    modelo.variaveis(req, res);
});

router.get('/xkeychat', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Canais e modelos aprovados (ativos) do XKEYchat da empresa, filtrados pelo tipo do canal do formato (oficial: CLOUDAPI_WHATSAPP; modelo de mensagem: ZAPI/EVOLUTIONAPI). Sem o XKEYchat ativo: <code>{ ativo: false }</code>. Exige 110.01.` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', required: true } */
    /* #swagger.parameters['formato'] = { in: 'query', type: 'string', description: 'WHATSAPP_OFICIAL ou WHATSAPP_MODELO_MENSAGEM.' } */
    modelo.xkeychat(req, res);
});

router.post('/previa', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Prévia do modelo com um título e um cliente fictícios (a empresa é a do modelo): <code>html</code> no e-mail, <code>texto</code> no WhatsApp; nos modelos aprovados, o texto do modelo do XKEYchat com as variáveis preenchidas. Exige 110.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, formato: 'WHATSAPP_TEXT', texto: 'Olá »C1[000], o título »N0[000] venceu em »G3[000].', variaveis: [], template_texto: '' } } */
    modelo.previa(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Um modelo de carta de cobrança, com <code>usos</code> (regras, integrações, cartas e boletos enviados, envios do XKEYchat). Empresa não liberada: 404. Exige 110.01.` */
    modelo.read(req, res);
});

router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra um modelo. E-mail/WhatsApp texto: <code>texto</code> (só caracteres que o desktop guarda, sem emojis). Modelos aprovados: <code>template_id</code>, <code>template_nome</code>, <code>canal_id</code>, <code>anexo</code> (SEM_ANEXO ou DOCUMENTO_BOLETO) e <code>variaveis</code> [{ id, valor }]. Descrição sem repetir na empresa. 422 com a lista de problemas. Exige 110.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'Cobrança 5 dias', filial: 1, formato: 'WHATSAPP_TEXT', texto: 'Olá »C1[000]...' } } */
    modelo.create(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera o modelo (mesmos campos do cadastro). Modelo usado em regra de cobrança automática não muda de empresa. Exige 110.01.` */
    modelo.update(req, res);
});

router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários modelos (códigos separados por vírgula), tudo ou nada: em uso (regras, integrações, cartas/boletos enviados ou envios do XKEYchat) responde 409 com <code>bloqueados</code> e nada é excluído. Exige 110.01.` */
    modelo.delete(req, res);
});

module.exports = router;
