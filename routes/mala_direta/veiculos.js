var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var veiculos = require('../../controllers/mala_direta/veiculos');

/*
 * Mala direta de veículos (SAX desktop: TForm_EtiqVeiculos; permissão 318). As etiquetas saem por POST /etiquetas/gerar
 * com a origem VEICULO.
 */

/* GET opções da tela */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Mala direta - Veículos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Opções dos filtros da mala direta de veículos: atividades, cidades e estados dos clientes com veículo e os valores aceitos de pessoa, ativo, combustível e ordem. Exige a permissão 318.01.` */
    veiculos.opcoes(req, res);
});

/* GET veículos da mala direta */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Mala direta - Veículos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Veículos que atendem aos filtros, com o cliente e o endereço dele (até 5.000; <code>truncado</code> avisa quando há mais). O <code>id</code> de cada linha vai em <code>registros</code> de POST /etiquetas/gerar (origem VEICULO). Exige a permissão 318.01.<br><br>
        <b>Exemplo</b>: <code>GET /mala_direta/veiculos?combustivel=DIESEL&estado=PR</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras da placa, do modelo, da marca, da frota ou do cliente; número também no código do veículo.' } */
    /* #swagger.parameters['vendedor'] = { in: 'query', type: 'string', description: 'Vendedor do cliente.' } */
    /* #swagger.parameters['cliente'] = { in: 'query', type: 'string', description: 'Cliente dono do veículo.' } */
    /* #swagger.parameters['atividade'] = { in: 'query', type: 'integer', description: 'Atividade do cliente.' } */
    /* #swagger.parameters['cliente_de'] = { in: 'query', type: 'integer', description: 'Código do cliente: de.' } */
    /* #swagger.parameters['cliente_ate'] = { in: 'query', type: 'integer', description: 'Código do cliente: até.' } */
    /* #swagger.parameters['pessoa'] = { in: 'query', type: 'string', description: 'TODAS, FISICA ou JURIDICA.', example: 'TODAS' } */
    /* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'Cliente ativo: TODOS, S ou N.', example: 'TODOS' } */
    /* #swagger.parameters['cidade'] = { in: 'query', type: 'string', description: 'Cidade do cliente.' } */
    /* #swagger.parameters['estado'] = { in: 'query', type: 'string', description: 'Estado (UF) do cliente.' } */
    /* #swagger.parameters['combustivel'] = { in: 'query', type: 'string', description: 'TODOS, ALCOOL, BI_COMBUSTIVEL, DIESEL, GASOLINA, GNV, ELETRICO ou OUTRO.', example: 'TODOS' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'CIDADE (estado, cidade e nome), NOME, PLACA ou CODIGO.', example: 'CIDADE' } */
    veiculos.listar(req, res);
});

module.exports = router;
