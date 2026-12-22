const express = require('express');
const router = express.Router();
const monitorCbs = require('../../controllers/fiscal/monitor_cbs');

/*
 * Monitor interno da CBS (equipe da Xkey): tela do Acesso restrito, antes de entrar numa empresa, sem o JWT de empresa.
 * Entrar confere o e-mail e a senha do Acesso restrito na Xkey; consultar e exportar usam a chave devolvida
 * (controllers/fiscal/monitor_cbs.js, docs/fiscal/monitor_cbs.md). Não é liberado para tokens de integração.
 */

router.post('/entrar', (req, res) => {
	/* #swagger.tags = ['Interno - Monitor da CBS'] */
	/* #swagger.description = `Uso interno da Xkey. Confere { email, senha } do Acesso restrito na Xkey (equipe da Xkey nos grupos liberados) e devolve <code>{ chave }</code>, assinada por 12 horas, para consultar e exportar o monitor sem pedir a senha de novo (a lista de empresas devolvida pela Xkey fica na memória da API com a mesma validade). Cada entrada fica no log da API. 401 sem acesso; 422 sem os campos; 429 muitas tentativas; 503 Xkey fora do ar.` */
	monitorCbs.entrar(req, res);
});

router.get('/', (req, res) => {
	/* #swagger.tags = ['Interno - Monitor da CBS'] */
	/* #swagger.description = `Uso interno da Xkey (header <code>x-chave-monitor</code>). Saúde técnica da integração com a Apuração Assistida da CBS em cada empresa da lista do Acesso restrito, só com dados técnicos (sem valores, notas nem dados de clientes e fornecedores): <code>{ gerado_em, em_cache, em_andamento, progresso: { lidas, total }, resumo: { acao_xkey, acao_cliente, ok, nao_usa, nao_monitorada, erro }, instabilidade: [{ api, rotulo, empresas, total }], formatos_novos: [{ api, caminho, empresas, primeira_vez, ultima_vez }], empresas: [{ cnpj, nome, prefixo, servidor_proprio, situacao (ACAO_XKEY, ACAO_CLIENTE, OK, NAO_USA, NAO_MONITORADA, ERRO), situacao_rotulo, motivos, script: { creditos, debitos, darf, pagamentos, painel, credencial, faltando }, liberado, raizes: [{ base, credencial (SEM, ACEITA, RECUSADA, SEM_RESPOSTA, NAO_TESTADA), testada_em, validade, credencial_dias, ambiente, producao_confirmada_em, agendado, apis: [{ api, ultima_concluida, dias_sem_busca, ultima_falha: { em, mensagem }, falhas_hoje, usadas_hoje }], validacao: { situacao, concluida_em }, contratada (S, N ou null quando a Xkey não respondeu: Apuração CBS contratada para a raiz), documentos: { mes_anterior, mes_atual: { periodo (AAAA-MM), creditos, debitos, quantidade } } (documentos com a posição da Receita no mês de apuração, só contagens) }], formatos_novos, semaforo: { criticos, atencao, em_dia } }] }</code>. Até 4 empresas lidas por vez, 10 s por empresa, resultado guardado 10 minutos (<code>?atualizar=1</code> lê de novo). A resposta espera até 25 s: o que não terminou segue em segundo plano e vem com <code>em_andamento: true</code> (consulte de novo). Filtros opcionais <code>texto</code> (nome, CNPJ ou prefixo), <code>situacao</code> (uma ou várias, por vírgula) e <code>contratada=N</code> (empresas com alguma raiz sem contrato), sem mudar resumo, instabilidade e formatos. 401 sem chave válida (ou depois de a API reiniciar).` */
	monitorCbs.index(req, res);
});

router.get('/exportar/:formato', (req, res) => {
	/* #swagger.tags = ['Interno - Monitor da CBS'] */
	/* #swagger.description = `Uso interno da Xkey. Lista do monitor em <code>xlsx</code> ou <code>csv</code> (";" e BOM), com os filtros <code>texto</code>, <code>situacao</code> e <code>contratada=N</code>; espera a leitura de todas as empresas. Chave no header <code>x-chave-monitor</code> ou em <code>?chave=</code> (download direto pelo navegador). Colunas da fase 3: Apuração CBS contratada, Documentos mês anterior e Documentos mês atual (créditos + débitos da CBS por mês de apuração; número com uma raiz, <code>raiz: n</code> separados por | com várias). 401 sem chave válida; 422 formato inválido.` */
	monitorCbs.exportar(req, res);
});

module.exports = router;
