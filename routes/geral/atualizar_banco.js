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
	/* #swagger.description = `Inicia a atualização { email, senha, cnpjs } (e-mail e senha do Acesso restrito, conferidos na Xkey; <code>cnpjs</code> = as empresas escolhidas, que precisam estar na lista do Acesso restrito; sem ela, todas). Percorre essas empresas, consulta o prefixo e o IP de cada uma na Xkey e aplica, um banco de cada vez, todas as versões de versao_script_sax (cadastro central, versao_sax >= 1.5.3.0) que o banco ainda não tem, como o Atualizar banco do desktop. Empresas no mesmo banco são atualizadas uma vez; banco sem nenhuma versão anotada fica de fora. Servidor próprio (url_node na Xkey, IP da rede interna do cliente): atualizado pela API do cliente (POST &lt;url_node&gt;/atualizar_banco/iniciar com <code>remoto: true</code>), depois das empresas do servidor da Xkey, com o andamento copiado para esta situação. Com <code>remoto: true</code> (chamada da API central), esta API atualiza todas pelo IP. Responde 202 com a situação e a <code>chave</code> (12 horas) para acompanhar e parar; roda em segundo plano. 409 com outra em andamento (se ela está sem andamento há 30 minutos, é encerrada e esta começa); 401 sem acesso na Xkey; 422 com cnpjs vazia ou sem nenhuma empresa habilitada; 503 sem a conexão com o cadastro central (XKEYHOSTS_DB_*).` */
	atualizarBanco.iniciar(req, res);
});

router.post('/verificar', (req, res) => {
	/* #swagger.tags = ['Geral'] */
	/* #swagger.description = `Confere em segundo plano, sem executar nada, quantas versões de versao_script_sax faltam no banco de cada empresa da lista do Acesso restrito { email, senha, cnpjs?, remoto? } (conferidos na Xkey; <code>cnpjs</code> limita às escolhidas; servidor próprio conferido pela API do cliente, como no iniciar). O resultado vem no GET em <code>verificacao.bancos</code> (CNPJ -> situacao em_dia, pendente, sem_historico ou erro; pendentes, primeira_pendente, ultima_pendente) e é refeito a cada empresa atualizada; a tela não deixa marcar as em dia. Com uma verificação em andamento devolve a situação dela; 409 com uma atualização em andamento (a atualização interrompe a verificação). Responde 202 com a <code>chave</code>.` */
	atualizarBanco.verificar(req, res);
});

router.get('/backup', (req, res) => {
	/* #swagger.tags = ['Geral'] */
	/* #swagger.description = `Situação do Backup de banco de dados de quem pede (header <code>x-chave-atualizacao</code>): <code>situacao</code> do último backup dele (nenhuma, gerando, pronto, baixando, concluido, cancelado, erro, expirado), empresa, prefixo, <code>atual</code> (etapa), <code>bancos</code> (cada um com situacao: aguardando, exportando, exportado, aviso, inexistente, ignorado, erro, cancelado; bytes), <code>arquivo</code> (nome do .zip), <code>tamanho</code>, <code>enviado</code> e <code>expira</code> (até quando o arquivo pronto pode ser baixado); e <code>outros</code>: os backups em andamento dos outros usuários (usuario, cnpj, nome, prefixo, situacao, criado). 401 sem chave válida.` */
	atualizarBanco.backupSituacao(req, res);
});

router.post('/backup/acesso', (req, res) => {
	/* #swagger.tags = ['Geral'] */
	/* #swagger.description = `Confere { email, senha } do Acesso restrito na Xkey e devolve a situação do backup (com os backups em andamento dos outros usuários em <code>outros</code>) e a <code>chave</code>, para a tela avisar antes de pedir um backup. 401 sem acesso na Xkey; 422 sem os campos.` */
	atualizarBanco.backupAcesso(req, res);
});

router.post('/backup/iniciar', (req, res) => {
	/* #swagger.tags = ['Geral'] */
	/* #swagger.description = `Inicia o backup de uma empresa { email, senha, cnpj, xlog } (e-mail e senha do Acesso restrito, conferidos na Xkey; a empresa precisa estar na lista dele; <code>xlog: false</code> deixa o banco _xlog de fora, sem o campo ele entra): mysqldump de cada banco do prefixo que existir (_financeiro, _pedagogico, _principal, _producao, _publico, _sped_efd, _xlog, _shopping), compactados em segundo plano num .zip na pasta temporária do servidor da API (os.tmpdir()/saxweb_backup_banco, ou BACKUP_PASTA), com um .sql por banco, como o Utilitário. Responde 202 com a situação (gerando), a <code>chave</code> (acompanhar e cancelar) e o <code>codigo</code> do download (GET /atualizar_banco/backup/download/:codigo quando a situação for "pronto"). Um backup por banco e por usuário: 409 com a mensagem e <code>ocupado</code> (usuario, empresa, situacao) quando o banco está com o backup de outro usuário ou quem pede já tem um. Servidor próprio (url_node): gerado pela API do cliente (POST &lt;url_node&gt;/atualizar_banco/backup/iniciar com <code>remoto: true</code>). 401 sem acesso na Xkey; 422 empresa fora da lista ou sem banco; 503 sem o mysqldump.` */
	atualizarBanco.backupIniciar(req, res);
});

router.post('/backup/cancelar', (req, res) => {
	/* #swagger.tags = ['Geral'] */
	/* #swagger.description = `Cancela o backup de quem pede: gerando, o mysqldump é encerrado; pronto ou baixando, o download é interrompido. O arquivo é apagado do servidor. Header <code>x-chave-atualizacao</code>; 409 sem backup dele em andamento.` */
	atualizarBanco.backupCancelar(req, res);
});

router.get('/backup/download/:codigo', (req, res) => {
	/* #swagger.tags = ['Geral'] */
	/* #swagger.description = `Download do .zip gerado no servidor, com o <code>codigo</code> devolvido pelo iniciar: quando o envio termina, o arquivo é apagado do servidor. Download interrompido pode ser repetido até 30 minutos depois de pronto (depois disso o arquivo é apagado). 409 ainda gerando ou já sendo baixado; 410 código inválido, já baixado, vencido ou cancelado — com uma página que avisa a tela (postMessage).` */
	atualizarBanco.backupDownload(req, res);
});

router.post('/parar', (req, res) => {
	/* #swagger.tags = ['Geral'] */
	/* #swagger.description = `Para a atualização depois do banco que está sendo atualizado (as empresas seguintes ficam como &quot;parado&quot;). Com <code>{ forcar: true }</code> (atualização travada, ex.: timeout de uma API de cliente), encerra na hora: as empresas que não terminaram ficam como &quot;parado&quot;, a rotina presa não segue para outra versão ou banco e já dá para iniciar outra (o comando que estiver rodando no banco não é desfeito; a versão dele não é anotada). Sem andamento por 30 minutos, a situação traz <code>travada: true</code> e o próximo iniciar encerra a anterior sozinho. Header <code>x-chave-atualizacao</code>; 401 sem chave válida; 409 sem atualização em andamento.` */
	atualizarBanco.parar(req, res);
});

module.exports = router;
