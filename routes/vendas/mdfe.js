var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var mdfe = require("../../controllers/vendas/mdfe");
var cadastro = require("../../controllers/vendas/mdfe_cadastro");

/* GET MDF-e (consulta) */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Consulta de MDF-e, só das empresas liberadas ao usuário. Mais recentes primeiro. Cada linha traz <code>pode_transmitir</code>, <code>pode_consultar_sefaz</code>, <code>pode_damdfe</code>, <code>pode_encerrar</code> e <code>pode_cancelar</code>.<br><br>
        <b>Exemplo</b>: <code>GET /mdfe?filial=1&data_inicial=2023-01-01&situacoes=A,E&texto=120</code>` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', example: 1 } */
    /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', description: 'Emissão a partir de (AAAA-MM-DD).' } */
    /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', description: 'Emissão até (AAAA-MM-DD).' } */
    /* #swagger.parameters['transacao'] = { in: 'query', type: 'string', description: 'Empresa e transação no formato filial-código.', example: '1-33' } */
    /* #swagger.parameters['serie'] = { in: 'query', type: 'integer', description: 'Código da série.' } */
    /* #swagger.parameters['cancelada'] = { in: 'query', type: 'string', description: 'S ou N.' } */
    /* #swagger.parameters['situacoes'] = { in: 'query', type: 'string', description: 'Situações separadas por vírgula: N, P, T, R, A, E, D, C.', example: 'A,E' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Número, chave de acesso (com ou sem máscara) ou placa; vale junto com os demais filtros.' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /mdfe/filtros.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'chave,condutores' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;data_emissao&quot;,&quot;ordem&quot;:&quot;desc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    mdfe.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores, opções e filtros prontos do filtro avançado da consulta de MDF-e.` */
    mdfe.filtros(req, res);
});

/* GET opções dos filtros rápidos */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresas do usuário, séries de MDF-e (modelo 58), transações usadas em MDF-e e situações.` */
    mdfe.opcoes(req, res);
});

/* Cadastro (incluir/alterar): leituras do formulário. Exigem a 033.01 (403 com o caminho). */
router.get('/cadastro/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Listas do cadastro de MDF-e (emitente, transportador, modal, carroceria, rodado, eixos, tipo de carga...), empresas liberadas ao usuário e o vendedor padrão (parâmetro VENDEDOR_PRINC). <code>pagamento: { disponivel, formas, recebimentos, componentes, antecipacoes }</code> são as opções do pagamento do frete; <code>disponivel</code> é false no banco sem as tabelas dele.` */
    cadastro.opcoes(req, res);
});

router.get('/cadastro/empresa/:filial', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Transações de MDF-e (tipo H, ativas, liberadas ao vendedor) com as séries modelo 58 de cada uma (numeração, próximo número e dados adicionais), RNTRC e UF/cidade da empresa. ?transacao= mantém a transação já gravada na lista.` */
    cadastro.empresa(req, res);
});

router.get('/cadastro/municipios', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cidades da UF (código IBGE e nome). <code>GET /mdfe/cadastro/municipios?uf=PR</code>` */
    cadastro.municipios(req, res);
});

router.get('/cadastro/documento', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `NF-e (faturamento) ou CT-e próprio para referenciar no MDF-e, com chave, valor, peso e produto: mesma matriz/filial da empresa, não cancelado e com chave; 422 com o motivo. <code>?filial=1&tipo=NFE&codigo=123</code>` */
    cadastro.documento(req, res);
});

router.get('/cadastro/veiculo/:codigo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Dados do veículo (cadastro de veículos) para a tração e para o reboque, com o proprietário. ?filial= compara o proprietário com a empresa.` */
    cadastro.veiculo(req, res);
});

router.get('/cadastro/condutor/:codigo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Nome e CPF do colaborador escolhido como condutor.` */
    cadastro.condutor(req, res);
});

router.get('/:id/edicao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `MDF-e no formato do formulário de alteração; <code>editavel</code> diz se ainda pode ser alterado (não transmitido ou rejeitado, sem protocolo). <code>pagamentos</code> vem no mesmo formato do <code>POST /mdfe</code>.` */
    cadastro.edicao(req, res);
});

/* MDF-e em aberto: os do SAX para o aviso do veículo e os da SEFAZ (antes das rotas com /:id) */
router.get('/abertos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `MDF-e autorizados e não encerrados no SAX que podem fazer a SEFAZ recusar um novo: os da mesma placa e, de qualquer placa, os com mais de 30 dias, nas filiais com o mesmo CNPJ base. É só um aviso. <code>{ total, outras_empresas (em filial não liberada ao usuário, sem os dados), mdfes: [{ id, numero, serie, empresa, placa, data_emissao, dias, uf_carregamento, uf_descarregamento, rejeicao ('611', '662', '462', '686' ou null), motivo, pode_encerrar }] }</code>. 422 sem empresa ou placa; 404 empresa não liberada.` */
    /* #swagger.parameters['filial'] = { in: 'query', required: true, type: 'integer' } */
    /* #swagger.parameters['placa'] = { in: 'query', required: true, type: 'string' } */
    /* #swagger.parameters['tipo_emitente'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['uf_carregamento'] = { in: 'query', type: 'string' } */
    /* #swagger.parameters['uf_descarregamento'] = { in: 'query', type: 'string' } */
    /* #swagger.parameters['ignorar'] = { in: 'query', type: 'string', description: 'Código do MDF-e em edição' } */
    mdfe.abertos(req, res);
});

router.get('/abertos_sefaz', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `MDF-e que a SEFAZ tem em aberto para o CNPJ da empresa, estejam ou não no SAX, no ambiente da empresa: <code>{ filial, empresa, ambiente, mensagem, simulado, mdfes: [{ chave, protocolo, numero, serie, id (null fora do SAX), no_sax, sem_acesso, situacao, situacao_nome, placa, data_emissao, dias, uf_carregamento, uf_descarregamento, pode_encerrar, pode_consultar }] }</code>. Não altera nada. 404 empresa não liberada; 409 empresa sem o SysNF; 502 recusada pela SEFAZ (codigo consulta_recusada); 503 SEFAZ sem resposta (sefaz_sem_resposta) ou SysNF sem esta consulta (sysnf_desatualizado). Exige 033.20.` */
    /* #swagger.parameters['filial'] = { in: 'query', required: true, type: 'integer' } */
    mdfe.abertosSefaz(req, res);
});

/* Encerrar pelo XML do MDF-e, esteja ou não no SAX (antes das rotas com /:id) */
router.post('/encerrar_xml/previa', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lê o XML autorizado (mdfeProc) de um MDF-e para encerrar, sem enviar nada: <code>{ pode, impedimentos, chave, numero, serie, ambiente, protocolo, data_emissao, filial, empresa_nome, id (código no SAX ou null), sugestao: { data, uf, municipio, municipio_nome } }</code>. 422 (codigo arquivo_invalido) com o motivo: maior que 2 MB, com DOCTYPE, sem protocolo, protocolo de outra chave, não autorizado ou de outro modelo; 404 (codigo empresa_nao_liberada) quando o MDF-e não é de empresa liberada ao usuário. Exige 033.20.` */
    /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { xml: '<mdfeProc>...</mdfeProc>' } } */
    mdfe.previaEncerrarXml(req, res);
});

router.post('/encerrar_xml', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Encerra na SEFAZ, pelo SysNF, o MDF-e do XML enviado. <code>data</code> (AAAA-MM-DD) entre a emissão e hoje e <code>municipio</code> (código IBGE) são os confirmados pelo usuário; chave, protocolo e ambiente saem do XML. O MDF-e que está no SAX passa a encerrado; o que não está só tem o evento enviado e registrado no log. 200 <code>{ success, message, situacao, protocolo_evento, data_registro, simulado, aviso, recuperado }</code> (os três últimos só quando se aplicam). Erros com <code>{ message, erros, situacao, codigo, chave_acesso }</code>: 409 o que impede; 404 empresa não liberada; 422 arquivo, data ou cidade inválidos; 422 recusado pela SEFAZ (codigo evento_recusado); 409 ja_encerrado ou ja_cancelado quando a SEFAZ já tem o outro evento (a situação no SAX é atualizada pela consulta); 503 sem conexão ou com o SysNF fora, sem nada enviado; 504 sem resposta conclusiva (codigo evento_pendente: repetir é seguro); 500 nao_gravado quando a SEFAZ registrou e a gravação falhou (use consultar_sefaz). Sem o aceite da SEFAZ o MDF-e não muda, e o protocolo da autorização nunca é trocado. Exige 033.20.` */
    /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { xml: '<mdfeProc>...</mdfeProc>', data: '2026-12-22', municipio: 3550308 } } */
    mdfe.encerrarXml(req, res);
});

/* POST MDF-e */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Inclui o MDF-e (não transmite: use <code>POST /mdfe/:id/transmitir</code>). Numera pela série (automática, sugerida ou informada). No transporte para terceiros (tipo de emitente 1, 3, ou 2 com veículo de terceiro) o CIOT é obrigatório e, com um único documento, também o NCM do produto e o pagamento do frete (o de <code>pagamentos</code> ou as parcelas do CT-e com banco e agência). Exige 033.01; 422 com todos os campos a corrigir em <code>erros</code>; 409 com número já usado na série.<br><br><code>pagamentos</code> (opcional): lista de <code>{ responsavel_nome, responsavel_documento, valor_contrato, forma: 'A_VISTA' ou 'A_PRAZO', valor_adiantamento, antecipa_adiantamento, antecipacao_parcelas: 'NAO_PERMITE', 'PERMITE', 'PERMITE_COM_CONFIRMACAO' ou null, alto_desempenho, recebimento: 'CONTA_BANCARIA', 'PIX' ou 'INSTITUICAO_PAGAMENTO', banco, agencia, chave_pix, cnpj_instituicao, componentes: [{ tipo: 'FRETE', 'VALE_PEDAGIO', 'IMPOSTOS', 'DESPESAS' ou 'OUTROS', valor, descricao }], parcelas: [{ numero, vencimento, valor }] }</code>. Os componentes somam o valor do contrato; a prazo, adiantamento mais parcelas também. Com algum pagamento, a transmissão não usa o do CT-e.` */
    cadastro.create(req, res);
});

/* PUT MDF-e */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera o MDF-e não transmitido ou rejeitado, sem protocolo (409 nos demais). Empresa e série não mudam. Sem o campo <code>pagamentos</code>, os pagamentos do frete gravados são mantidos; a lista vazia apaga e volta a valer o das parcelas do CT-e. Exige 033.01.` */
    cadastro.update(req, res);
});

/* GET XML do MDF-e */
router.get('/:id/xml', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Arquivo XML guardado do MDF-e (autorizado, encerrado, cancelado ou denegado). ?tipo=cancelamento devolve o XML do cancelamento. Exige 033.20 (403 com o caminho); sem XML guardado, 422.` */
    mdfe.xml(req, res);
});

router.post('/:id/recuperar_xml', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Guarda no SAX o XML autorizado do MDF-e (autorizado, encerrado ou cancelado): o do SysNF ou, com <code>arquivo</code> (texto do XML, até 2 MB), o enviado. O arquivo só é aceito com a assinatura íntegra, a chave do MDF-e e o digest igual ao da SEFAZ; o XML nunca é remontado pelo cadastro e o do cancelamento não muda. 200 <code>{ gravado, origem ('guardado', 'arquivo', 'sysnf' ou 'sefaz'), protocolo, mensagem }</code>. 404 (codigo xml_nao_encontrado) quando só o arquivo resolve; 422 (codigo arquivo_invalido) com o motivo; 409 na situação que não tem XML; 503 sem os dados da SEFAZ para conferir. Exige 033.20.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { arquivo: '<mdfeProc>...</mdfeProc>' } } */
    mdfe.recuperarXml(req, res);
});

/* Emissão pelo SysNF */
router.get('/:id/previa_emissao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Confere o MDF-e antes de transmitir pelo SysNF, sem enviar: <code>{ pronto, pendencias (configuração da empresa, situação e cadastro), erros, configuracao, avisos (não impedem), pagamento_origem ('MDFE', 'CTE' ou null), situacao, usa_sysnf, ambiente, numero, serie, corpo, abertos (os de GET /mdfe/abertos, ou null se não foi possível conferir) }</code>. Só modal rodoviário. Exige 033.20; 404 se a empresa não é liberada ao usuário.` */
    mdfe.previaEmissao(req, res);
});

router.post('/:id/transmitir', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Transmite o MDF-e à SEFAZ pelo SysNF (sem corpo). 200 autorizado: <code>{ situacao: 'A', mensagem, numero, serie, chave_acesso, protocolo, ambiente, xml_gravado }</code>. Erros com <code>{ message, erros, situacao, codigo, chave_acesso }</code>: 422 cadastro incompleto ou rejeitado (situacao R); 409 já transmitido, em andamento, pendente ou empresa não habilitada; 504 sem resposta conclusiva (situacao P: não transmita de novo, use consultar_sefaz). Exige 033.20.` */
    mdfe.transmitir(req, res);
});

router.post('/:id/consultar_sefaz', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Consulta o MDF-e na SEFAZ e atualiza a situação (autorizado, encerrado, cancelado; o pendente que a SEFAZ não conhece volta a rejeitado; o encerrado só no SAX, que a SEFAZ devolve autorizado e sem o evento, volta a autorizado, com <code>reaberto: true</code>). Vale também para o transmitido pelo SAX desktop. <code>{ situacao, situacao_sefaz, mensagem, atualizado, chave_acesso, protocolo, cstat, motivo, ambiente }</code>. 422 sem chave de acesso. Exige 033.20.` */
    mdfe.consultarSefaz(req, res);
});

router.get('/:id/previa_encerramento', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Confere o encerramento, sem enviar: <code>{ pode, impedimentos, numero, serie, ambiente, chave, data_emissao, sugestao: { data (hoje), uf, municipio, municipio_nome (descarregamento do cadastro) } }</code>. Só o autorizado e não cancelado. Exige 033.20; 404 se a empresa não é liberada ao usuário.` */
    mdfe.previaEncerramento(req, res);
});

router.post('/:id/encerrar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Encerra o MDF-e na SEFAZ pelo SysNF (vale também para o transmitido pelo SAX desktop). <code>data</code> (AAAA-MM-DD) entre a emissão e hoje; <code>municipio</code> é o código IBGE. 200 <code>{ success, message, situacao, protocolo_evento, data_registro, simulado, aviso, recuperado }</code> (os três últimos só quando se aplicam), com situacao 'E'. Erros com <code>{ message, erros, situacao, codigo, chave_acesso }</code>: 409 o que impede; 422 data ou cidade inválida; 422 recusado pela SEFAZ (codigo evento_recusado); 409 ja_encerrado ou ja_cancelado quando a SEFAZ já tem o outro evento (a situação no SAX é atualizada pela consulta); 503 sem conexão ou com o SysNF fora, sem nada enviado; 504 sem resposta conclusiva (codigo evento_pendente: repetir é seguro); 500 nao_gravado quando a SEFAZ registrou e a gravação falhou (use consultar_sefaz). Sem o aceite da SEFAZ o MDF-e não muda, e o protocolo da autorização nunca é trocado. Exige 033.20.` */
    /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { data: '2026-12-22', municipio: 3550308 } } */
    mdfe.encerrar(req, res);
});

router.get('/:id/previa_cancelamento', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Confere o cancelamento, sem enviar: <code>{ pode, impedimentos, numero, serie, ambiente, chave }</code>. Só o autorizado: o encerrado não pode mais ser cancelado. Exige 033.03; 404 se a empresa não é liberada ao usuário.` */
    mdfe.previaCancelamento(req, res);
});

router.post('/:id/cancelar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cancela o MDF-e na SEFAZ pelo SysNF (vale também para o transmitido pelo SAX desktop) e guarda o XML do evento. <code>justificativa</code> de 15 a 255 caracteres. 200 <code>{ success, message, situacao, protocolo_evento, data_registro, simulado, aviso, recuperado }</code> (os três últimos só quando se aplicam), com situacao 'C'. Erros com <code>{ message, erros, situacao, codigo, chave_acesso }</code>: 409 o que impede; 422 justificativa inválida; 422 recusado pela SEFAZ (codigo evento_recusado); 409 ja_encerrado ou ja_cancelado quando a SEFAZ já tem o outro evento (a situação no SAX é atualizada pela consulta); 503 sem conexão ou com o SysNF fora, sem nada enviado; 504 sem resposta conclusiva (codigo evento_pendente: repetir é seguro); 500 nao_gravado quando a SEFAZ registrou e a gravação falhou (use consultar_sefaz). Sem o aceite da SEFAZ o MDF-e não muda, e o protocolo da autorização nunca é trocado. Exige 033.03.` */
    /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { justificativa: 'Viagem cancelada pelo cliente' } } */
    mdfe.cancelar(req, res);
});

router.get('/:id/damdfe', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `DAMDFE em PDF do MDF-e autorizado, encerrado ou cancelado. O transmitido pelo SAX desktop sai do XML guardado; 404 sem o XML e 409 se não foi autorizado. Exige 033.02 (403 com o caminho).` */
    mdfe.damdfe(req, res);
});

/* GET MDF-e completo */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `MDF-e com transmissão, transporte, percurso, veículo, reboque, carga, condutores, CIOT, notas referenciadas, seguros e observações, mais <code>pode_transmitir</code>, <code>pode_consultar_sefaz</code>, <code>pode_damdfe</code>, <code>pode_encerrar</code>, <code>pode_cancelar</code> e <code>pode_recuperar_xml</code> (pela situação do MDF-e) e <code>usa_sysnf</code> (a empresa emite MDF-e pelo SysNF). <code>pagamentos</code> são os do frete informados no MDF-e e <code>pagamento_origem</code> diz de onde sai o que vai no XML: 'MDFE', 'CTE' (parcelas do CT-e) ou null.` */
    mdfe.read(req, res);
});

/* DELETE MDF-e */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários MDF-e (códigos separados por vírgula), tudo ou nada: só não transmitidos ou rejeitados e sem protocolo na SEFAZ; os demais respondem 409 com a lista em <code>bloqueados</code>. Apaga junto condutores, CIOT, notas, trajeto, seguros, pagamento do frete e XML. Exige 033.04 e 033.09.` */
    mdfe.delete(req, res);
});

module.exports = router;
