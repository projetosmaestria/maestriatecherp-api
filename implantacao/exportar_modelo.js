#!/usr/bin/env node
/*
 * Gera o PACOTE da base modelo (implantacao/modelo/): a estrutura de cada banco e os catálogos oficiais em arquivos, que
 * vão junto com o código da API. A rota POST /implantacao usa o pacote para criar a base de um cliente novo, então funciona
 * num servidor MySQL vazio, sem nenhuma base modelo instalada nele. Só lê a base de origem (mysqldump e SELECT).
 *
 * Quando gerar de novo: depois de atualizar a base modelo (implantacao/aplicar_scripts.js modelo e "Atualizar banco" no prefixo
 * modelo) e de cada versão que mude a estrutura. Envie a pasta implantacao/modelo/ junto com o código da API.
 *
 * Uso: node implantacao/exportar_modelo.js [prefixo_da_modelo] [pasta_de_destino]
 *   prefixo_da_modelo  padrão: MODELO_PREFIXO do .env, senão "modelo"
 *   pasta_de_destino   padrão: implantacao/modelo (ou IMPLANTACAO_PACOTE_PASTA)
 * Servidor da modelo: MODELO_HOST, DB_LOCAL_HOST ou DB_HOST do .env da API; usuário e senha: DB_USER/DB_PASSWORD.
 */
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const servidores = require('../services/implantacao/servidor');
const pacote = require('../services/implantacao/pacote');

(async () => {
	const prefixo = process.argv[2] || servidores.prefixoModelo();
	if (!/^[A-Za-z0-9_]{1,40}$/.test(prefixo)) throw new Error(`Prefixo inválido: ${prefixo}`);
	const origem = servidores.servidorOrigem();
	const pasta = process.argv[3] ? path.resolve(process.argv[3]) : pacote.pastaDoPacote();
	console.log(`Gerando o pacote da base modelo ${prefixo}_* (${origem.host}) em ${pasta}...`);
	const manifesto = await pacote.exportar({ origem, prefixoOrigem: prefixo, pasta, aoAvancar: (texto) => process.stdout.write(`\r${texto}`.padEnd(100)) });
	console.log(`\nPacote gerado: ${manifesto.catalogos.length} tabelas de catálogo, ${manifesto.versoes_anotadas} versões anotadas, MySQL ${manifesto.mysql}.`);
})().catch((erro) => { console.error(`\n${erro.message}`); process.exit(1); });
