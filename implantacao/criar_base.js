#!/usr/bin/env node
/*
 * Cria a base de um cliente novo pela linha de comando, com o mesmo código da rota POST /implantacao (services/implantacao/):
 * para o suporte, e para testar sem subir a API. O arquivo JSON tem o mesmo corpo da rota (prefixo, ip, pacotes, empresa e
 * supervisor; ver routes/geral/implantacao.js). Não deixe o arquivo com a senha do supervisor guardado depois do uso.
 *
 * Uso: node implantacao/criar_base.js dados.json
 * Servidor de banco: o DB_LOCAL_HOST do .env, se houver; senão o "ip" do arquivo. Usuário e senha: DB_USER/DB_PASSWORD.
 */
const fs = require('fs');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const implantacao = require('../services/implantacao');

const ESPERA_MS = 1500;
const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));

(async () => {
	const arquivo = process.argv[2];
	if (!arquivo) throw new Error('Uso: node implantacao/criar_base.js dados.json');
	const corpo = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
	let t;
	try {
		t = await implantacao.iniciar(corpo);
	} catch (erro) {
		console.error(`${erro.message}${erro.erros ? `\n - ${erro.erros.join('\n - ')}` : ''}`);
		process.exit(erro.status === 422 ? 3 : 1);
	}
	console.log(`Implantação ${t.id} (${t.prefixo}) iniciada.`);
	let ultimo = '';
	for (;;) {
		await esperar(ESPERA_MS);
		t = implantacao.situacao(t.id);
		const linha = `[${t.etapas.map((e) => ({ aguardando: '.', executando: '>', ok: '+', aviso: '!', ignorado: '-', erro: 'x' }[e.situacao])).join('')}] ${t.atual}`;
		if (linha !== ultimo) { console.log(linha); ultimo = linha; }
		if (t.situacao === 'concluido' || t.situacao === 'erro') break;
	}
	t.etapas.forEach((e) => console.log(` ${e.situacao.padEnd(10)} ${e.nome}${e.detalhe ? ` — ${e.detalhe}` : ''}`));
	t.avisos.forEach((a) => console.log(`Aviso: ${a}`));
	if (t.situacao === 'erro') {
		console.error(`Falhou: ${t.erro}`);
		process.exit(2);
	}
	console.log('Resultado:', JSON.stringify(t.resultado, null, 2));
})().catch((erro) => { console.error(erro.message); process.exit(1); });
