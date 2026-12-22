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
	   #swagger.description = 'Painel da CBS das empresas (filiais) liberadas ao usuário: { data: { gerado_em, parametros: { dias_credito_travado, dia_fechamento, por_empresa }, resumo: { criticos, atencao, em_dia }, empresas: [{ filial, nome, cnpj, base, semaforo (CRITICO, ATENCAO ou EM_DIA), semaforo_rotulo, motivos: [{ nivel, bloco, codigo, texto, link, filtro, quantidade, valor }], buscas: { credencial: { situacao (OK, RECUSADA ou SEM_CREDENCIAL), rotulo, recusada_em, mensagem }, ambiente, ambiente_rotulo, agendado, apis: [{ api, rotulo, ultima_concluida, dias_sem_busca, usadas_hoje, restantes_hoje, proxima_automatica, ultima_falha, situacao (OK, ATRASADA, NUNCA ou FALHOU) }] }, debitos, creditos, darf, pagamentos }] } }. O filtro de cada motivo vai tal qual para o filtro da tela do link. Sem a permissão da tela de origem (créditos 1052.01, débitos 1060.01, pagamentos 1063.01; DARF do período 1060.01 e das notas 1052.01), o bloco volta { bloqueado: true, mensagem, caminho, codigo }. Exige 1064.01; 409 quando o banco ainda não tem o script_painel_cbs.' */
	painel.index(req, res);
});

module.exports = router;
