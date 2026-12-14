var express = require('express');
var verificarjwt = require('../../middlewares/verificarjwt');
var c = require('../../controllers/crm/lead');
var imp = require('../../controllers/crm/lead_importacao');
var funil = require('../../controllers/crm/lead_funil');
var compromissos = require('../../controllers/crm/lead_compromissos');

/*
 * CRM e BI > Leads (191). As permissões são conferidas no controller; a visibilidade (191.11 leads de outros, 191.12
 * vencidos e a empresa da estratégia) vale em todos os endpoints.
 */
var router = express.Router();

/* GET listagem (191.01): texto, evento, midia, estrategia, fase, situacao, probabilidade, vendedor, operador, captador, responsaveis_modo, data_campo, data_de, data_ate, convertido, vencidos, duplicado, sem_tarefas, ids, avancado, somente_total, colunas, ordem, offset, limit */
router.get('/', verificarjwt, c.index);
/* GET filtros: campos, operadores e filtros prontos do filtro avançado e as colunas da grid */
router.get('/filtros', verificarjwt, c.filtros);
/* GET opcoes: estratégias com as fases, situações, eventos, probabilidades, tipos de telefone, padrões e o que o usuário pode */
router.get('/opcoes', verificarjwt, c.opcoes);
/* GET busca leve para os modais (texto, ordem, offset, limit) */
router.get('/busca', verificarjwt, c.busca);
/* POST duplicidade: leads com o mesmo e-mail, CPF/CNPJ ou telefone (aviso; não bloqueia) */
router.post('/duplicidade', verificarjwt, c.duplicidade);
/* PUT atribuir vendedor ou operador/captador aos leads escolhidos (191.13; tudo ou nada) */
router.put('/atribuir', verificarjwt, c.atribuir);
/* GET funil de leads (191.01): estrategia + filtros da listagem; colunas por fase com quantidade e cartões */
router.get('/funil', verificarjwt, funil.funil);
/* GET relatório de leads (191.17): filtros e ordem da listagem + notas, historico, tarefas, compromissos, indicacoes */
router.get('/relatorio', verificarjwt, funil.relatorio);
/* Importação por planilha (191.10 + 191.14): padrões do evento e DDD, prévia (sem gravar) e gravação (acima de 1.000 linhas em segundo plano) */
router.get('/importacao/padroes', verificarjwt, imp.padroes);
router.post('/importacao/previa', verificarjwt, imp.previa);
router.post('/importacao', verificarjwt, imp.importar);
router.get('/:id', verificarjwt, c.read);
/* GET compromissos da Agenda ligados ao lead (191.01): próximos e os 10 anteriores */
router.get('/:id/compromissos', verificarjwt, compromissos.compromissos);
/* GET resumo para a prévia da listagem */
router.get('/:id/resumo', verificarjwt, c.resumo);
/* GET/POST notas e histórico do lead (POST com a 191.03; a situação escolhida muda a situação do lead) */
router.get('/:id/notas', verificarjwt, c.notas);
router.post('/:id/notas', verificarjwt, c.incluirNota);
/* PUT fase (191.03; vendedor/operador do lead, lead sem os dois ou supervisor; 409 convertido) */
router.put('/:id/fase', verificarjwt, c.mudarFase);
/* PUT retorno agendado: responsável, data/hora e concluído (191.16) */
router.put('/:id/retorno', verificarjwt, c.retorno);
/* GET leads parecidos (mesmo e-mail, CPF/CNPJ ou telefone) */
router.get('/:id/parecidos', verificarjwt, c.parecidos);
/* GET clientes com o mesmo CPF/CNPJ, e-mail ou telefone do lead */
router.get('/:id/clientes_parecidos', verificarjwt, c.clientesParecidos);
/* POST converter usando um cliente existente (191.07; 409 se já convertido) */
router.post('/:id/converter', verificarjwt, c.converter);
/* POST indicações do lead: leads novos indicados por ele (191.02; tudo ou nada) */
router.post('/:id/indicacoes', verificarjwt, imp.indicacoes);
router.post('/', verificarjwt, c.create);
router.put('/:id', verificarjwt, c.update);
/* DELETE leads (191.04; tudo ou nada, 409 com os vínculos); com tarefas ligadas, 409 confirmar_tarefas com a quantidade até vir ?tarefas=1 */
router.delete('/:id', verificarjwt, c.delete);

module.exports = router;
