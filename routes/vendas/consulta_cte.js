const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const cte = require('../../controllers/vendas/consulta_cte');

/* Venda e Faturamento > Vendas > Consulta CTE (permissões 033 - Faturamento - Consultas). Transmitir, consultar na SEFAZ, DACTE, cancelamento, carta de correção, e-mail e recuperação do XML. */

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'Empresas liberadas, séries e transações usadas nos CT-e, situações, o período inicial e o que o usuário pode (excluir: 033.04+033.09; totalizar: 033.22; transmitir, consultar_sefaz e carta: 033.20; cancelar: 033.03; dacte: 033.02). Exige 033.01.' */
	cte.opcoes(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `CT-e emitidos (principal.cad_cte) das empresas liberadas: texto (número, remetente, emitente, destinatário, tomador,
	   transação, chave ou município de envio/fim), empresa, de/ate (data de saída; padrão os últimos 30 dias), transacao (filial-código), serie,
	   cancelamento (todas|canceladas|nao_canceladas), situacoes (A,N,D,R,C; pendentes e transmitidas sempre entram), ordem, offset, limit. Exige 033.01.` */
	cte.index(req, res);
});
router.get('/lote/conferir', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Confere os CT-e marcados antes de uma operação em lote, sem enviar nada: { operacao, prontos, com_pendencia, producao (prontos em ambiente
	   de produção), itens: [{ id, numero, serie, empresa, emitente, tomador, situacao, situacao_nome, ambiente, pronto, pendencias }] }. A execução é feita CT-e a CT-e pelas
	   rotas individuais (transmitir com lote: true, consultar_sefaz e recuperar_xml). 422 sem ids ou com mais de 100. Exige 033.01, 033.20 e 471.01; para transmitir,
	   também 471.02.` */
	/* #swagger.parameters['ids'] = { in: 'query', required: true, type: 'string', description: 'Códigos separados por vírgula (até 100)' } */
	/* #swagger.parameters['operacao'] = { in: 'query', required: true, type: 'string', enum: ['transmitir', 'consultar', 'recuperar_xml'] } */
	cte.conferirLote(req, res);
});
router.get('/lote/divergencias', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Relação de divergências: dos CT-e marcados e ainda não autorizados, os que não podem ser transmitidos e o motivo de cada um:
	   { conferidos, ja_transmitidos (autorizados, denegados ou cancelados), itens: [{ id, numero, serie, emitente, tomador, situacao_nome, pendencias }] }. Exige 033.01, 471.01 e 471.03.` */
	/* #swagger.parameters['ids'] = { in: 'query', required: true, type: 'string', description: 'Códigos separados por vírgula (até 100)' } */
	cte.divergenciasLote(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'Detalhe do CT-e: transmissão, tomador e partes, serviços, documentos, itens da carga, eventos, parcelas, XML guardados, o que impede excluir, usa_sysnf (a empresa emite CT-e pelo SysNF) e pode. Exige 033.01.' */
	cte.detalhe(req, res);
});
router.get('/:id/xml', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'XML guardado do CT-e (xml_cte); tipo=carta baixa o da carta de correção e tipo=cancelamento o do cancelamento (guardado no SysNF; 404 se o CT-e foi cancelado pelo desktop). Exige 033.01.' */
	cte.xml(req, res);
});
router.get('/:id/previa_emissao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'Confere o CT-e antes de transmitir pelo SysNF, sem enviar: { pronto, pendencias (configuração da empresa, situação e cadastro), erros, configuracao, situacao, usa_sysnf, ambiente, numero, serie, corpo (o que seria enviado ao SysNF) }. Só modal rodoviário; tipos normal, complemento e substituto. Exige 033.01 e 033.20.' */
	cte.previaEmissao(req, res);
});
router.get('/:id/contingencia', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Confere o CT-e e a situação da SEFAZ antes de transmitir em contingência, sem enviar: { pronto, pendencias, ambiente, numero, serie,
	   sefaz: { uf, normal, contingencia: { em_operacao, autorizador (SVC-RS ou SVC-SP, conforme a UF), mensagem, previsao_retorno } }, liberada (a SVC está ativa),
	   limites da justificativa }. Com pendências, sefaz vem null. Exige 033.01 e 033.20.` */
	cte.previaContingencia(req, res);
});
router.post('/:id/transmitir', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Transmite o CT-e pelo SysNF (POST /api/v1/cte/emitir) e grava o resultado em cad_cte e o XML em xml_cte. 200 { situacao: 'A', chave_acesso,
	   protocolo, ambiente, xml_gravado, email }; em produção, se a empresa envia o CT-e por e-mail ao autorizar, email traz { enviado_para } ou { erro } (senão, null). Erros { message, erros, situacao, codigo }: 409 já transmitido, em transmissão, pendente, empresa sem CT-e no SysNF
	   (codigo cte_nao_habilitado) ou ambiente divergente; 422 cadastro incompleto ou rejeitado (situacao R) ou denegado (D); 504 sem resposta conclusiva
	   (situacao P: use consultar_sefaz, nunca transmita de novo); 502/503 falha do SysNF. Corpo opcional { lote: true (transmissão em lote: exige também 471.01 e 471.02 e sai assim no log), email: false
	   (não envia o e-mail automático), contingencia: { justificativa (15 a 250 caracteres) } (transmite na SEFAZ virtual de contingência da UF; 409 svc_indisponivel se ela não está ativa) }. Exige 033.01 e 033.20.` */
	/* #swagger.parameters['body'] = { in: 'body', required: false, schema: { lote: true, email: true, contingencia: { justificativa: 'SEFAZ do estado sem resposta desde as 10h' } } } */
	cte.transmitir(req, res);
});
router.post('/:id/consultar_sefaz', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Consulta a situação do CT-e na SEFAZ pelo SysNF (vale também para o transmitido pelo desktop) e atualiza o cad_cte: autorizado completa
	   os dados e guarda o XML, cancelado marca C e exclui os títulos em aberto (titulos_excluidos, titulos_mantidos), denegado D e "não consta" libera a transmissão que ficou pendente. 200 { situacao, situacao_sefaz, mensagem,
	   atualizado, chave_acesso, protocolo, cstat, motivo, ambiente }. Exige 033.01 e 033.20.` */
	cte.consultarSefaz(req, res);
});
router.get('/:id/dacte', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'DACTE em PDF (inline) pelo SysNF: o do SysNF ou, para o CT-e transmitido pelo desktop ou cancelado, gerado do XML guardado. Não sai para CT-e não transmitido, rejeitado ou em transmissão, nem de série de terceiros ou sem impressão. Exige 033.01 e 033.02.' */
	cte.dacte(req, res);
});
router.get('/:id/cancelamento', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Confere o cancelamento, sem enviar: { pode, impedimentos, numero, serie, ambiente, limites (da justificativa), titulos (a receber em aberto,
	   que serão excluídos), tem_carta }. Impede: CT-e não autorizado ou já cancelado, de substituição, com título recebido ou com boleto registrado no banco.
	   Exige 033.01 e 033.03.` */
	cte.previaCancelamento(req, res);
});
router.post('/:id/cancelar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Cancela o CT-e na SEFAZ pelo SysNF (vale também para o transmitido pelo desktop), marca o cad_cte como cancelado e exclui os títulos em aberto
	   das parcelas. Corpo { justificativa } de 15 a 255 caracteres. 200 { situacao: 'C', protocolo, titulos_excluidos, titulos_mantidos, recuperado, fora_do_prazo }.
	   409 impedido (erros); 422 justificativa inválida ou recusado pela SEFAZ (codigo evento_recusado); 504 sem resposta conclusiva (codigo evento_pendente:
	   repetir é seguro). Exige 033.01 e 033.03.` */
	/* #swagger.parameters['body'] = { in: 'body', required: true, schema: { justificativa: 'Frete contratado em duplicidade' } } */
	cte.cancelar(req, res);
});
router.get('/:id/carta_correcao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Dados para a carta de correção: { pode, impedimentos, sequencia (a próxima), ultima, correcoes (as da última carta), grupos (campos que podem ser
	   corrigidos, com o valor atual do XML), limites, numero, serie, ambiente }. Exige 033.01 e 033.20.` */
	cte.previaCarta(req, res);
});
router.post('/:id/carta_correcao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Envia a carta de correção pelo SysNF. Corpo { correcoes: [{ grupo, campo, valor }] }: a carta nova substitui a anterior, então envie todas as
	   correções que devem valer. 200 { sequencia, protocolo, correcoes, recuperado }. 409 CT-e não autorizado, cancelado ou com 20 cartas; 422 correção inválida
	   (erros) ou recusada pela SEFAZ; 504 sem resposta conclusiva (repetir é seguro). Exige 033.01 e 033.20.` */
	/* #swagger.parameters['body'] = { in: 'body', required: true, schema: { correcoes: [{ grupo: 'rem', campo: 'xLgr', valor: 'Rua Nova' }] } } */
	cte.enviarCarta(req, res);
});
router.get('/:id/carta_correcao/pdf', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'Carta de correção mais recente em PDF (inline), gerada pelo SysNF a partir do XML guardado (do SAX Web ou do desktop). 404 sem carta. Exige 033.01 e 033.02.' */
	cte.pdfCarta(req, res);
});
router.get('/:id/email', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Prévia do envio por e-mail: { pode, impedimentos, para (e-mail fiscal do tomador ou, sem ele, o do cadastro), do_cadastro_fiscal, tomador,
	   email_empresa, envio_anterior, remetente, dacte (se o PDF vai junto), ambiente, numero, serie, limites }. Impede: CT-e não autorizado ou cancelado, XML não guardado
	   ou sem o protocolo e conta de e-mail da empresa incompleta. Exige 033.01 e 033.20.` */
	cte.previaEmail(req, res);
});
router.post('/:id/email', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Envia o XML autorizado e o DACTE (se a empresa gera o PDF) pela conta de notas e documentos da empresa e grava a data do envio. Corpo
	   { para (até 10 e-mails separados por ponto e vírgula), mensagem }. 200 { enviado_para, data_envio, dacte, aviso, assunto }. 409 impedido (erros); 422 e-mail
	   inválido ou empresa sem conta; 502 o servidor de e-mail recusou (codigo email_recusado). Exige 033.01 e 033.20.` */
	/* #swagger.parameters['body'] = { in: 'body', required: true, schema: { para: 'fiscal@exemplo.com.br', mensagem: 'Segue o CT-e da coleta.' } } */
	cte.enviarEmail(req, res);
});
router.post('/:id/recuperar_xml', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Recupera o XML autorizado do CT-e e guarda no SAX: do arquivo enviado (assinatura conferida), do SysNF ou juntando o protocolo da SEFAZ ao
	   CT-e assinado. Corpo { arquivo: texto do XML (opcional) }. 200 { gravado, origem (guardado|arquivo|sysnf|sefaz), protocolo, mensagem }. 404 com codigo
	   xml_nao_encontrado: só o arquivo resolve; 409 CT-e sem resposta da SEFAZ; 422 arquivo de outro CT-e, alterado ou que não é CT-e; 503 a SEFAZ não devolveu o
	   protocolo. Exige 033.01 e 033.20.` */
	/* #swagger.parameters['body'] = { in: 'body', required: false, schema: { arquivo: '<cteProc>...</cteProc>' } } */
	cte.recuperarXml(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'Exclui o CT-e não transmitido ou rejeitado, sem título recebido, com serviços, documentos, itens, XML, eventos, títulos em aberto e parcelas. Exige 033.04 e 033.09.' */
	cte.excluir(req, res);
});

module.exports = router;
