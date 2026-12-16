const express = require('express');
const router = express.Router();
const implantacao = require('../../controllers/geral/implantacao');

/*
 * Implantação de cliente novo, chamada pelo portal de chamados (sem JWT: a base ainda não existe). Autenticada pelo segredo de
 * serviço IMPLANTACAO_TOKEN no header x-implantacao-token (controllers/geral/implantacao.js).
 */

router.post('/', (req, res) => {
	/* #swagger.tags = ['Geral'] */
	/* #swagger.description = `Cria a base de um cliente novo e cadastra a empresa e o supervisor. Header <code>x-implantacao-token</code>. Corpo: <code>prefixo</code> (minúsculas, números e _; os bancos viram <prefixo>_principal etc.), <code>ip</code> (servidor de banco), <code>pacotes</code> (["comercio"]), <code>empresa</code> { cnpj, razao_social, nome_fantasia, inscricao_estadual, regime_tributario (S Simples | N normal), cnae, telefone, email, site, endereco { cep, logradouro, numero, complemento, bairro, cidade, uf, codigo_ibge } } e <code>supervisor</code> { nome, email, apelido?, senha provisória }. Roda em segundo plano: responde 202 com a tarefa (<code>id</code>) para acompanhar no GET. 401 segredo inválido; 403 IP não liberado; 409 o prefixo já existe no servidor ou há outra implantação em andamento; 422 dados inválidos (lista em <code>erros</code>); 429 muitas tentativas; 503 desligada (sem IMPLANTACAO_TOKEN) ou base modelo ausente.` */
	implantacao.iniciar(req, res);
});

router.post('/token', (req, res) => {
	/* #swagger.tags = ['Geral'] */
	/* #swagger.description = `Gera o token da API do SAX Web para um cliente que já tem base (o que antes só o desktop fazia em Parâmetros da API), chamado pelo portal de chamados. Header <code>x-implantacao-token</code>. Corpo: <code>prefixo</code> (prefixo dos bancos do cliente) e <code>ip</code> (servidor de banco). Grava em <code>&lt;prefixo&gt;_principal.parametro_api_sax</code> um token novo, ativo e com tudo liberado (todas as empresas, marcas, fornecedores, setores e centros de custo e todas as permissões por recurso); os tokens que já existem não mudam. Responde 201 com <code>prefixo</code>, <code>ip</code> e <code>token</code> (o portal grava como token da API da habilitação). 401 segredo inválido; 403 IP não liberado (IMPLANTACAO_SERVIDORES); 404 o prefixo não foi encontrado no servidor de banco informado (<code>codigo</code> prefixo_nao_encontrado; o portal pede para conferir o IP do banco); 422 dados inválidos (lista em <code>erros</code>); 429 muitas tentativas; 502 sem conexão com o servidor de banco; 503 desligada (sem IMPLANTACAO_TOKEN).` */
	implantacao.token(req, res);
});

router.get('/:id', (req, res) => {
	/* #swagger.tags = ['Geral'] */
	/* #swagger.description = `Andamento da implantação (header <code>x-implantacao-token</code>): <code>situacao</code> (aguardando, executando, concluido, erro), <code>atual</code>, <code>etapas</code> (cada uma com situacao: aguardando, executando, ok, aviso, ignorado, erro; detalhe), <code>avisos</code>, <code>resultado</code> (prefixo, bancos, empresa, supervisor, token_api: o portal grava como token da API da habilitação) e <code>erro</code>. Guardado por 12 horas. 404 se não existe.` */
	implantacao.situacao(req, res);
});

module.exports = router;
