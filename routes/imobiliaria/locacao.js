var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var locacao = require("../../controllers/imobiliaria/locacao");

/* GET contratos de locação */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os contratos de locação das empresas liberadas ao usuário, com locatário, imóveis, vigência, valor e próxima parcela.<br><br>
        <b>Exemplo</b>: <code>GET /locacao?texto=box 12&situacao=A&vigencia=a_vencer</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Número do contrato ou do locatário, nome/fantasia/documento do locatário, imóvel ou empresa.', example: 'box 12' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Código da empresa.', example: 1 } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'A (ativos), I (inativos) ou C (cancelados).', example: 'A' } */
    /* #swagger.parameters['aprovacao'] = { in: 'query', type: 'string', description: 'S (aprovados) ou N (pendentes de aprovação).', example: 'N' } */
    /* #swagger.parameters['vigencia'] = { in: 'query', type: 'string', description: 'vigente, a_vencer (próximos 90 dias) ou vencida.', example: 'vigente' } */
    /* #swagger.parameters['vencida_ate'] = { in: 'query', type: 'string', description: 'Contratos de locação vencidos: fim da vigência até esta data, inclusive (AAAA-MM-DD); contrato sem fim de vigência não entra.', example: '2026-11-16' } */
    /* #swagger.parameters['locatario'] = { in: 'query', type: 'integer', description: 'Código do cliente locatário.' } */
    /* #swagger.parameters['imovel'] = { in: 'query', type: 'integer', description: 'Código do imóvel (box).' } */
    /* #swagger.parameters['ids'] = { in: 'query', type: 'string', description: 'Só estes contratos (códigos separados por vírgula).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /locacao/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'parcelas_abertas,anexos' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;vigencia_final&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    locacao.index(req, res);
});

/* Rotas fixas antes de /:id */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da listagem de contratos de locação.` */
    locacao.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Opções do cadastro: empresas liberadas, empresa sugerida, índices financeiros, modelos do contrato, tipos de recebimento e formas de pagamento.` */
    locacao.opcoes(req, res);
});

router.get('/imovel/:imovel', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Dados do imóvel escolhido no formulário (identificação, valor sugerido) e a locação ativa que conflita com a vigência informada.` */
    /* #swagger.parameters['locacao'] = { in: 'query', type: 'string', description: 'Código do contrato em alteração (fica fora da conferência).' } */
    /* #swagger.parameters['inicio'] = { in: 'query', type: 'string', example: '2026-01-01' } */
    /* #swagger.parameters['fim'] = { in: 'query', type: 'string', example: '2027-12-31' } */
    locacao.imovel(req, res);
});

router.post('/calcular_parcelas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Calcula as parcelas, os descontos e o 13º sem gravar (corpo: dados do formulário, imoveis, descontos e, na alteração, codigo — as parcelas faturadas e em prévia ficam como estão).` */
    locacao.calcularParcelas(req, res);
});

router.get('/:id/resumo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Resumo do contrato para a prévia da listagem (locatário, imóveis, parcelas, observações com 449.09).` */
    locacao.resumo(req, res);
});

router.get('/:id/parcelas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Todas as parcelas do contrato (inclusive as canceladas) e os descontos.` */
    locacao.parcelas(req, res);
});

router.put('/:id/parcelas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera as parcelas em aberto ou em prévia do contrato (exige 449.03; valor bruto com 449.12): corpo { parcelas: [{ controle, parcela, tipo_recebimento, valor_bruto, valor_desconto, vencimento, original: {...} }], confirmar_repetidas }. Parcela faturada, cancelada ou alterada por outra pessoa responde 409; números repetidos no imóvel pedem confirmar_repetidas = 'S' (422 com repetidas).` */
    locacao.alterarParcelas(req, res);
});

router.get('/:id/decimos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Parcelas de 13º do contrato.` */
    locacao.decimos(req, res);
});

router.get('/:id/reajustes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Histórico de reajustes de aluguel dos imóveis do contrato.` */
    locacao.reajustes(req, res);
});

router.get('/:id/observacoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Histórico de observações do contrato (exige 449.09).` */
    locacao.observacoes(req, res);
});

router.post('/:id/observacoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Registra uma observação no histórico do contrato (corpo { observacao } ou { texto }; exige 449.08).` */
    locacao.registrarObservacao(req, res);
});

router.get('/:id/anexo/:anexo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Arquivo do anexo (inline; ?baixar=1 para download).` */
    locacao.anexo(req, res);
});

router.post('/:id/cancelar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cancela o contrato (corpo { data, motivo }; exige 449.06): parcelas, 13º, descontos, extras e Res Sperata não faturados ficam cancelados e os imóveis livres.` */
    locacao.cancelar(req, res);
});

router.post('/:id/desativar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Desativa o contrato (corpo { motivo }; exige 449.06).` */
    locacao.desativar(req, res);
});

router.post('/:id/ativar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Ativa o contrato inativo (corpo { motivo }; exige 449.06). Recusa contrato cancelado e imóvel em outra locação ativa.` */
    locacao.ativar(req, res);
});

router.post('/:id/duplicar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Duplica o contrato (corpo { vigencia_inicial, vigencia_final?, duracao?, copiar_anexos? }; exige 449.07 e 449.02). O novo vem sem parcelas.` */
    locacao.duplicar(req, res);
});

/* GET contrato */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    locacao.read(req, res);
});

/* POST contrato */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    locacao.create(req, res);
});

/* PUT contrato */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    locacao.update(req, res);
});

/* DELETE contrato(s): corpo { ids: [...] } ou /:id com códigos separados por vírgula */
router.delete('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    locacao.delete(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    locacao.delete(req, res);
});

module.exports = router;
