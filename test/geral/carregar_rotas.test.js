/*
 * Subida da API: montar todas as rotas (endpoints.js) acontece antes de existir requisição, logo sem empresa
 * identificada. Código que, ao carregar o arquivo, monte SQL com o banco da empresa (bancoEmpresa.prefixo(), PUB(),
 * filtros.SQL.X()) ou consulte o banco lança ErroSemEmpresa, o app.listen não é chamado e a API não sobe para nenhuma
 * empresa (17/11/2026: a ordenação do recebedor em controllers/compra/transferencia_setores.js derrubou o servidor).
 * Regra do CLAUDE.md: nada no topo do arquivo que monte SQL com o prefixo; use função.
 * Rodar: npx jest test/geral/carregar_rotas.test.js
 */
const express = require('express');

test('todas as rotas carregam sem empresa identificada (nada monta SQL do banco da empresa ao carregar o arquivo)', () => {
	const app = express();
	expect(() => require('../../endpoints')(app)).not.toThrow();
}, 120000);
