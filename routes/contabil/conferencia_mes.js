const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const conferencia = require('../../controllers/contabil/conferencia_mes');

/* Contábil e Escrita > SPED > Conferência do mês: o que precisa estar certo antes dos SPEDs e do fechamento. Só leitura. */

router.get('/:bloco', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Contábil - Conferência do mês']
	   #swagger.description = 'Confere um bloco do mês de uma empresa liberada ao usuário, sem gravar nada: { data: { bloco, filial, mes, mes_atual, itens: [{ chave, titulo, situacao, situacao_nome, texto, quantidade, exemplos (até 30) }] } }. Situações: GRAVE (vai impedir o fechamento), AVISO, OK, NEUTRO (não se aplica) e BLOQUEADO (sem a permissão da tela de origem, em codigo). Blocos e permissões: documentos e numeracao (368.01), espelho (382.01), ciap (398.01), bloco_k (1067.01), sped_fiscal e sped_contribuicoes (383.01; montam o arquivo em memória e demoram mais). 404 para bloco inexistente ou empresa não liberada; 422 sem a empresa, com o mês inválido ou futuro.'
	   #swagger.parameters['bloco'] = { in: 'path', required: true, type: 'string', description: 'documentos, numeracao, espelho, ciap, bloco_k, sped_fiscal ou sped_contribuicoes' }
	   #swagger.parameters['filial'] = { in: 'query', required: true, type: 'integer', description: 'Código da empresa' }
	   #swagger.parameters['mes'] = { in: 'query', required: true, type: 'string', description: 'Mês (AAAA-MM)' } */
	conferencia.show(req, res);
});

module.exports = router;
