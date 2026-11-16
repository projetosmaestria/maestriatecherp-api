var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var faturamentos = require("../../controllers/financeiro/faturamentos");
var fotos = require("../../controllers/financeiro/faturamento_fotos");

/* GET Faturamentos */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista as notas de faturamento (tabela faturamentos), com série e cliente/fornecedor associados embutidos em cada registro (exceto no modo dashboard).<br><br>
            <b>Como funciona a busca:</b> todos os filtros abaixo são opcionais e combináveis (AND).<br><br>
            <b>Modos de resumo</b> — os parâmetros resumo_mensal, resumo_vendedor e resumo_cliente (abaixo) mudam completamente o formato da resposta: em vez da listagem normal, retornam totais agrupados (usados pelos dashboards). Só um desses modos deve ser usado por vez; se mais de um vier, resumo_mensal tem prioridade, depois resumo_vendedor, depois resumo_cliente.<br><br>
            <b>Exemplo simples</b> — faturamentos da filial 1: <code>GET /faturamentos?filial=1</code><br>
            <b>Exemplo combinando filtros</b> — faturamentos do vendedor 12, saídos em julho/2026: <code>GET /faturamentos?vendedor=12&data_inicial=2026-07-01&data_final=2026-07-31</code><br>
            <b>Exemplo de busca textual</b> — por filial, série, número da NF ou data: <code>GET /faturamentos?texto=12345</code><br>
            <b>Exemplo de resumo</b> — total faturado por mês: <code>GET /faturamentos?resumo_mensal=S&data_inicial=2026-01-01&data_final=2026-12-31</code>` */

        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular (paginação). Padrão: 0. Não se aplica aos modos de resumo.', example: 0 } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade máxima de registros retornados. Padrão: 100. Use -1 para trazer todos, sem paginar. Não se aplica aos modos de resumo.', example: 100 } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação, em JSON válido. Envie um array com um objeto contendo campo e ordem, por exemplo campo igual a data_saida_entrada e ordem igual a asc. Padrão: codigo desc. Não se aplica aos modos de resumo.', example: '[{campo:data_saida_entrada,ordem:asc}]' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca livre em filial, série, número da NF e data de saída/entrada. Termine o texto com vírgula, ponto, mais, menos, asterisco ou aspas e envie apenas dígitos para buscar por código exato em vez de texto.', example: '12345' } */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date', description: 'Data inicial do intervalo (AAAA-MM-DD), aplicada à data de saída/entrada (DATA_SAIDA_ENTRADA).', example: '2026-07-01' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', description: 'Data final do intervalo (AAAA-MM-DD), aplicada à data de saída/entrada (DATA_SAIDA_ENTRADA).', example: '2026-07-31' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Código da filial/empresa.', example: 1 } */
        /* #swagger.parameters['vendedor'] = { in: 'query', type: 'string', description: 'Código do vendedor (coluna VEND1). Aceita um único código ou uma lista separada por vírgula. O parâmetro vend1 é um alias equivalente.', example: '12,34' } */
        /* #swagger.parameters['cli_for'] = { in: 'query', type: 'string', description: 'Filtra pelo tipo de cliente/fornecedor da nota. Valores: C (cliente) ou F (fornecedor).', example: 'C' } */
        /* #swagger.parameters['gerar_bi'] = { in: 'query', type: 'string', description: 'Filtra pelas notas cuja transação (models/geral/transacoes) tenha gerar_bi igual ao valor informado.', example: 'S' } */
        /* #swagger.parameters['dashboard'] = { in: 'query', type: 'string', description: 'Use o valor S (maiúsculo) para retornar apenas os campos filial, vendedor_id, dt_saida_entrada e total_nf, sem os relacionamentos de série/cliente/fornecedor (consulta mais leve, usada pelos dashboards).', example: 'S' } */
        /* #swagger.parameters['resumo_mensal'] = { in: 'query', type: 'string', description: 'Use o valor S (maiúsculo) para retornar, em vez da listagem, o total faturado (total_nf) e a contagem de clientes distintos agrupados por mês (AAAA-MM) da data de saída/entrada.', example: 'S' } */
        /* #swagger.parameters['resumo_vendedor'] = { in: 'query', type: 'string', description: 'Use o valor S (maiúsculo) para retornar, em vez da listagem, o total faturado (total_nf) agrupado por vendedor (VEND1).', example: 'S' } */
        /* #swagger.parameters['resumo_filial'] = { in: 'query', type: 'string', description: 'Use o valor S (maiúsculo) para retornar, em vez da listagem, o total faturado (total_nf) agrupado por filial (FILIAL).', example: 'S' } */
        /* #swagger.parameters['resumo_cliente'] = { in: 'query', type: 'string', description: 'Use o valor S (maiúsculo) para retornar, em vez da listagem, o total faturado (total_nf) agrupado por cliente (CODIGO_CLI_FOR), com nome do cliente embutido — ordenado do maior para o menor total (usado na Curva ABC).', example: 'S' } */
    faturamentos.index(req, res);
});

/* GET Faturamento */
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Catálogo do filtro avançado do Gerenciador de faturamentos (campos, operadores, opções e filtros prontos).' */
	faturamentos.filtros(req, res);
});

/* Prévia e "Mais ações" da listagem (controllers/financeiro/faturamento_acoes.js) */
const acoes = require("../../controllers/financeiro/faturamento_acoes");
router.get('/:id/resumo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Prévia da nota na listagem: cliente/fornecedor (nome conforme o parâmetro EXIBIR_NOME_CLI_FOR_GERENC), número, série, chave e situação da NF-e, empresa, transação, valores, principais itens, títulos gerados e pedidos de origem. Nota de empresa não liberada, de outro vendedor (sem 033.17) ou de fornecedor fora da lista do colaborador: 404.' */
	acoes.resumo(req, res);
});
router.get('/:id/xml', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Arquivo XML da NF-e (xml_fatur) para baixar: só NF-e autorizada, denegada ou cancelada de série própria. ?tipo=cancelamento devolve o XML do cancelamento. Exige 033.20 (403 com o caminho); sem XML guardado, 422.' */
	acoes.xml(req, res);
});
router.post('/:id/email', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Envia o XML da NF-e autorizada por e-mail, pelo servidor de e-mail da empresa da nota (Empresa > E-mail no SAX desktop), e grava a data do envio (DATA_ENVIO_EMAIL_NFE) com log. Corpo: { para: "a@b.com; c@d.com", mensagem }. Exige 033.20 (403); dados inválidos ou e-mail da empresa não configurado: 422; recusa do servidor de e-mail: 502.' */
	acoes.email(req, res);
});

router.post('/:id/whatsapp', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Envia o XML da NF-e autorizada ao celular do cliente pelo XKEYchat da empresa da nota (fila de envios; o DANFE continua no SAX desktop). Corpo: { mensagem }. Exige 033.20 e 1032.03 (403); cliente com "Não receber mensagens por WhatsApp" ou XKEYchat inativo: 409; sem XML ou celular: 422.' */
	acoes.whatsapp(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Retorna uma nota de faturamento específica pelo código, com série e cliente associados embutidos no resultado. O campo observacoes (armazenado como blob) é decodificado para texto na resposta.` */
    faturamentos.read(req, res);
});

/* PUT Faturamento */
/* Fotos do faturamento (aplicativo). Contrato em docs/faturamento_app_whatsapp.md */
router.get('/:id/fotos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.description = 'Lista as fotos do faturamento: { fotos: [{ id, nome, data, usuario, tamanho, mime, url }] }.' */
    fotos.index(req, res);
});
router.post('/:id/fotos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.description = 'Envia fotos do faturamento (multipart/form-data, um ou vários arquivos JPG/PNG de até 10 MB, até 20 por vez). Nota de entrada exige 032.01. Se algum arquivo for inválido, nenhum é gravado (422).' */
    fotos.enviar(req, res);
});
router.get('/:id/fotos/:foto/arquivo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.description = 'Arquivo da foto (inline; ?download=1 para baixar).' */
    fotos.arquivo(req, res);
});
router.delete('/:id/fotos/:foto', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.description = 'Exclui a foto (registro e arquivo). Nota de entrada exige 032.01.' */
    fotos.remover(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Atualiza os campos informados no corpo da requisição para a nota de faturamento identificada por :id (tabela faturamentos).` */
    faturamentos.update(req, res);
});

/* POST Faturamento */
router.post('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cria uma nova nota de faturamento (tabela faturamentos). Data de cadastro, data de emissão, hora de saída/entrada e situacao_nfe ('N') são preenchidas automaticamente.<br><br>
            Se cli_for = 'F' e codigo_cli_for for informado, os dados de endereço são copiados automaticamente do cadastro do fornecedor.<br><br>
            Se serie for informado, o próximo número de nota (ult_nf + 1) é calculado e gravado automaticamente em numero_nf, e o campo ult_nf da série é incrementado; se o corpo trouxer contas_pagar (array de parcelas), essas parcelas são criadas/atualizadas em contas a pagar vinculadas a esta nota, e parcelas antigas além da maior parcela enviada são removidas; se vendedor_id for informado, é gravado um vínculo em vend_nf.` */
        /* #swagger.parameters['contas_pagar'] = { in: 'body', type: 'array', description: 'Lista opcional de parcelas de contas a pagar a gerar vinculadas à nota (campo chave_mvto preenchido automaticamente com o código da nota). Cada item aceita os campos do model de contas a pagar, com juros, desconto e parcial assumindo 0/0/N quando omitidos.', example: [{ parcela: 1, valor: 500.0, vencimento: '2026-08-15', documento: 'NF-' }] } */
        /* #swagger.parameters['vendedor_id'] = { in: 'body', type: 'integer', description: 'Código do vendedor. Se informado, gera automaticamente um registro em vend_nf vinculando o vendedor a esta nota.', example: 12 } */
    faturamentos.create(req, res);
});

/* DELETE Faturamento */
router.delete('/:id', verificarjwt, async (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Exclui uma ou mais notas de faturamento (códigos separados por vírgula em :id), tudo ou nada: junto com a nota saem os itens (com o estoque devolvido), tributos, vendedores, rejeições da NF-e, fotos, envios do WhatsApp e os títulos em aberto que ela gerou.<br><br>
            Permissões: 033.09 (Excluir - Entrada) ou 033.04 (Excluir - Saída) e, para nota lançada antes de um balanço encerrado, 033.43 (403 com o caminho).<br>
            Nota com NF-e transmitida/autorizada/cancelada, título pago ou com baixa, serviços, lotes, comissões, custo, SPED, GNRE ou integrações bloqueia a exclusão: 409 com <code>bloqueados</code> (uma linha por nota com os motivos) e nenhuma nota é excluída.<br><br>
            <b>Exemplo</b>: <code>DELETE /faturamentos/12,13,14</code>` */
    faturamentos.delete(req, res);
});

/* POST Transmitir */
router.post('/transmitir', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Solicita a transmissão da nota fiscal eletrônica para o sistema legado SAX. Encaminha todo o corpo da requisição (mais um token de autenticação interno, adicionado automaticamente a partir de API_TOKEN) via POST para o endpoint legado <code>/sax/transmitirNotaFiscal</code> (host/porta definidos em API_HOST/API_PORT) e retorna a resposta recebida dele. Exige a permissão 033.20 (Nota Fiscal Eletrônica (NF-e)); sem ela responde 403 com o caminho.<br><br>
            <b>Importante:</b> os campos aceitos no corpo dependem inteiramente do contrato do endpoint legado — este controller apenas repassa o payload recebido, sem validar ou transformar campos específicos.` */
    faturamentos.transmitir(req, res);
});

module.exports = router;
