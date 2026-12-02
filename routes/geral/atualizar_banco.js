const express = require('express');
const router = express.Router();
const atualizarBanco = require('../../controllers/geral/atualizar_banco');

/*
 * Atualizar banco de dados de todas as empresas: tela do Acesso restrito que lista as empresas (antes de entrar em uma,
 * sem o JWT de empresa). Iniciar confere o e-mail e a senha do Acesso restrito na Xkey; acompanhar e parar usam a chave
 * devolvida pelo iniciar (controllers/geral/atualizar_banco.js).
 */

router.get('/', (req, res) => {
	/* #swagger.tags = ['Geral'] */
	/* #swagger.description = `Situação da atualização do banco de dados de todas as empresas (header <code>x-chave-atualizacao</code>, devolvida pelo iniciar): <code>situacao</code> (nenhuma, executando, concluido, parado, erro), <code>atual</code> (empresa e etapa em andamento), <code>contadores</code> e <code>empresas</code> (cada uma com situacao: aguardando, atualizando, atualizado, ja_atualizado, mesmo_banco, sem_historico, erro, parado; prefixo, servidor, versões aplicadas e o erro). 401 sem chave válida.` */
	atualizarBanco.situacao(req, res);
});

router.post('/iniciar', (req, res) => {
	/* #swagger.tags = ['Geral'] */
	/* #swagger.description = `Inicia a atualização { email, senha, cnpjs } (e-mail e senha do Acesso restrito, conferidos na Xkey; <code>cnpjs</code> = as empresas escolhidas, que precisam estar na lista do Acesso restrito; sem ela, todas). Percorre essas empresas, consulta o prefixo e o IP de cada uma na Xkey e aplica, um banco de cada vez, todas as versões de versao_script_sax (cadastro central, versao_sax >= 1.5.3.0) que o banco ainda não tem, como o Atualizar banco do desktop. Empresas no mesmo banco são atualizadas uma vez; banco sem nenhuma versão anotada fica de fora. Servidor próprio (url_node na Xkey, IP da rede interna do cliente): atualizado pela API do cliente (POST &lt;url_node&gt;/atualizar_banco/iniciar com <code>remoto: true</code>), depois das empresas do servidor da Xkey, com o andamento copiado para esta situação. Com <code>remoto: true</code> (chamada da API central), esta API atualiza todas pelo IP. Responde 202 com a situação e a <code>chave</code> (12 horas) para acompanhar e parar; roda em segundo plano. 409 com outra em andamento; 401 sem acesso na Xkey; 422 com cnpjs vazia ou sem nenhuma empresa habilitada; 503 sem a conexão com o cadastro central (XKEYHOSTS_DB_*).` */
	atualizarBanco.iniciar(req, res);
});

router.post('/verificar', (req, res) => {
	/* #swagger.tags = ['Geral'] */
	/* #swagger.description = `Confere em segundo plano, sem executar nada, quantas versões de versao_script_sax faltam no banco de cada empresa da lista do Acesso restrito { email, senha, cnpjs?, remoto? } (conferidos na Xkey; <code>cnpjs</code> limita às escolhidas; servidor próprio conferido pela API do cliente, como no iniciar). O resultado vem no GET em <code>verificacao.bancos</code> (CNPJ -> situacao em_dia, pendente, sem_historico ou erro; pendentes, primeira_pendente, ultima_pendente) e é refeito a cada empresa atualizada; a tela não deixa marcar as em dia. Com uma verificação em andamento devolve a situação dela; 409 com uma atualização em andamento (a atualização interrompe a verificação). Responde 202 com a <code>chave</code>.` */
	atualizarBanco.verificar(req, res);
});

router.get('/backup', (req, res) => {
	/* #swagger.tags = ['Geral'] */
	/* #swagger.description = `Situação do Backup de banco de dados (header <code>x-chave-atualizacao</code>): <code>situacao</code> (nenhuma, aguardando o download, executando, concluido, cancelado, erro, expirado), empresa, prefixo, <code>atual</code> (etapa), <code>bancos</code> (cada um com situacao: aguardando, exportando, exportado, aviso, inexistente, erro, cancelado; bytes), <code>arquivo</code> (nome do .zip) e <code>tamanho</code> enviado. 401 sem chave válida.` */
	atualizarBanco.backupSituacao(req, res);
});

router.post('/backup/iniciar', (req, res) => {
	/* #swagger.tags = ['Geral'] */
	/* #swagger.description = `Inicia o backup de uma empresa { email, senha, cnpj, xlog } (e-mail e senha do Acesso restrito, conferidos na Xkey; a empresa precisa estar na lista dele; <code>xlog: false</code> deixa o banco _xlog de fora, sem o campo ele entra): mysqldump de cada banco do prefixo que existir (_financeiro, _pedagogico, _principal, _producao, _publico, _sped_efd, _xlog, _shopping), compactados num .zip com um .sql por banco, como o Utilitário. Um backup por vez. Servidor próprio (url_node): feito pela API do cliente (POST &lt;url_node&gt;/atualizar_banco/backup/iniciar com <code>remoto: true</code>). Responde 202 com a situação, a <code>chave</code> (acompanhar e cancelar) e o <code>codigo</code> do download (GET /atualizar_banco/backup/download/:codigo, uso único, 2 minutos). Nada é gravado no servidor. 409 com outro em andamento; 401 sem acesso na Xkey; 422 empresa fora da lista ou sem banco; 503 sem o mysqldump (procurado no PATH e nas instalações comuns do Windows e do Linux).` */
	atualizarBanco.backupIniciar(req, res);
});

router.post('/backup/cancelar', (req, res) => {
	/* #swagger.tags = ['Geral'] */
	/* #swagger.description = `Cancela o backup em andamento (o download é interrompido) ou o que espera o download. Header <code>x-chave-atualizacao</code>; 409 sem backup em andamento.` */
	atualizarBanco.backupCancelar(req, res);
});

router.get('/backup/download/:codigo', (req, res) => {
	/* #swagger.tags = ['Geral'] */
	/* #swagger.description = `Download do backup direto no navegador, sem arquivo no servidor: com o <code>codigo</code> devolvido pelo iniciar (uso único, 2 minutos), faz o mysqldump de cada banco já compactando no .zip que vai sendo enviado. Falha no meio interrompe a conexão (o navegador mostra o download como falho); fechar o download cancela o backup. Código inválido ou vencido: 410 com uma página que avisa a tela (postMessage).` */
	atualizarBanco.backupDownload(req, res);
});

router.post('/parar', (req, res) => {
	/* #swagger.tags = ['Geral'] */
	/* #swagger.description = `Para a atualização depois do banco que está sendo atualizado (as empresas seguintes ficam como "parado"). Header <code>x-chave-atualizacao</code>; 401 sem chave válida; 409 sem atualização em andamento.` */
	atualizarBanco.parar(req, res);
});

module.exports = router;
