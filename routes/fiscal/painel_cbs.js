const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const painel = require('../../controllers/fiscal/painel_cbs');

/*
 * Painel da CBS: semáforo por empresa com os motivos e os blocos Buscas, Débitos, Créditos, DARF e Pagamentos.
 * Permissão 1064.01; cada bloco segue a permissão da tela de origem.
 */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Painel da CBS']
	   #swagger.description = 'Painel da CBS das empresas (filiais) liberadas ao usuário: { data: { gerado_em, parametros: { dias_credito_travado, dia_fechamento, por_empresa }, resumo: { criticos, atencao, em_dia }, empresas: [{ filial, nome, cnpj, base, semaforo (CRITICO, ATENCAO ou EM_DIA), semaforo_rotulo, motivos: [{ nivel, bloco, codigo, texto, link, filtro, quantidade, valor }], buscas: { credencial: { situacao (OK, RECUSADA ou SEM_CREDENCIAL), rotulo, recusada_em, mensagem }, ambiente, ambiente_rotulo, agendado, apis: [{ api, rotulo, ultima_concluida, dias_sem_busca, usadas_hoje, restantes_hoje, proxima_automatica, ultima_falha, situacao (OK, ATRASADA, NUNCA ou FALHOU) }] }, debitos, creditos, darf, pagamentos }] } }. O filtro de cada motivo vai tal qual para o filtro da tela do link. Sem a permissão da tela de origem (créditos 1052.01, débitos 1060.01, pagamentos 1063.01; DARF do período 1060.01 e das notas 1052.01), o bloco volta { bloqueado: true, mensagem, caminho, codigo }. Também devolve email: { empresa_ligado (alguma filial liberada ao usuário com o envio por e-mail ligado), receber (escolha do usuário; sem escolha, true), meu_email (e-mail do cadastro de colaboradores ou null), sem_script }. Também devolve licenca: { contratada, raizes, mensagem }, igual a GET /painel_cbs/licenca. Exige 1064.01; 409 quando o banco ainda não tem o script_painel_cbs.' */
	painel.index(req, res);
});

router.get('/licenca', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Painel da CBS']
	   #swagger.description = 'Contratação da Apuração assistida da CBS (docs/fiscal/fase3_cbs.md): { data: { contratada (alguma raiz da empresa contratada), raizes: [{ raiz (8 dígitos), contratada }], mensagem (texto para a tela quando não há contrato; null quando há) } }. A raiz é contratada pela variável APURACAO_CBS_ATIVO do servidor ou pelo módulo apuracao_cbs do cadastro da empresa na Xkey (CNPJ do login ou de uma filial da raiz). Sem contrato, as telas continuam abertas com o que já foi importado e as buscas na Receita respondem 403 com licenca: false. Só exige o login (sem permissão própria: não devolve dados sensíveis); nunca responde erro por falha da Xkey (contratada: false com a mensagem de não conferido).' */
	painel.licenca(req, res);
});

router.put('/email', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Painel da CBS']
	   #swagger.description = 'Liga ou desliga os alertas da CBS por e-mail para o usuário logado (docs/fiscal/email_alertas_cbs.md, decisão 4). Corpo { receber: true|false }. Sem escolha gravada, o usuário recebe quando a empresa liga o parâmetro "Enviar os alertas da CBS por e-mail". Grava em cbs_alerta_email_usuario com auditoria. Devolve { data: { empresa_ligado, receber, meu_email, sem_script } }. Exige 1064.01 (403 com o caminho); 422 sem receber booleano; 409 quando o banco ainda não tem o script_email_alertas_cbs.'
	   #swagger.parameters['body'] = { in: 'body', required: true, schema: { receber: true } } */
	painel.gravarEmail(req, res);
});

router.post('/email/teste', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Painel da CBS']
	   #swagger.description = 'Envia um e-mail de teste dos alertas da CBS para o e-mail do cadastro do usuário logado (decisão 11), pela conta de notas e documentos da primeira filial liberada com o envio ligado (ou a primeira liberada) e, sem ela, pela do financeiro, procurando na raiz do CNPJ. Devolve { data: { enviado_para, conta ("notas e documentos" ou "financeiro") }, message }. Exige 1064.01 (403); 422 sem e-mail no cadastro ou sem servidor de e-mail (com o caminho para configurar); 502 com o motivo quando o servidor recusa; 409 sem o script_email_alertas_cbs.' */
	painel.testarEmail(req, res);
});

module.exports = router;
