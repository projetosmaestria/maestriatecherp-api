#!/usr/bin/env node
/*
 * Recálculo geral do "local do produto" (prod_setor.LOCAL_PRODUTO) pelo endereço principal — decisão 11 do
 * endereçamento (docs/enderecamento/decisoes.md). Rodado uma vez junto com a publicação da etapa 3: o vínculo antigo
 * gravava os nomes de todos os endereços do produto unidos por " / ", sem histórico; a regra nova grava só o endereço
 * principal (sem principal, o primeiro pelo nome) e a rotina única só corrige os produtos tocados daqui para a frente.
 *
 * Usa a rotina única (services/enderecamento/local_produto.js): só produtos com endereço ATIVO no setor de estoque;
 * os demais ficam como estão (texto digitado no desktop). Cada setor grava numa transação, com o histórico em
 * prod_setor_historico como o desktop (o usuário de --usuario aparece como quem alterou).
 *
 *   node scripts/recalcular_local_produto.js <prefixo> [--setor=N] [--simular | --gravar --usuario=N] [--exemplos=10]
 *                                            [--host=H] [--porta=P]
 *
 * --simular (padrão): só lista, por setor, quantos produtos mudariam e alguns exemplos antes → depois; nada é gravado.
 * --gravar: grava. Exige --usuario (código do colaborador que aparece no histórico do desktop).
 * Banco: <prefixo>_principal/_publico em --host/--porta (padrão DB_LOCAL_HOST ou DB_HOST e DB_PORT do .env), com
 * DB_USER/DB_PASSWORD do .env. Faça backup de prod_setor antes de --gravar.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

/** Opções da linha de comando: { prefixo, gravar, setor, usuario, exemplos, host, porta, erro }. */
function lerOpcoes(argv) {
	const opcao = (nome) => {
		const a = argv.find((x) => x === `--${nome}` || x.startsWith(`--${nome}=`));
		if (!a) return undefined;
		return a.includes('=') ? a.slice(a.indexOf('=') + 1) : true;
	};
	const op = {
		prefixo: String(argv.find((a) => !a.startsWith('--')) || '').replace(/[^a-z0-9_]/gi, ''),
		gravar: opcao('gravar') === true,
		setor: Number(opcao('setor')) || 0,
		usuario: Number(opcao('usuario')) || 0,
		exemplos: Number(opcao('exemplos')) || 10,
		host: typeof opcao('host') === 'string' ? opcao('host') : null,
		porta: typeof opcao('porta') === 'string' ? opcao('porta') : null,
	};
	if (!op.prefixo) op.erro = 'Informe o prefixo do cliente (ex.: dp).';
	else if (op.gravar && opcao('simular')) op.erro = 'Use --simular ou --gravar, não os dois.';
	else if (op.gravar && !(op.usuario > 0)) op.erro = 'Com --gravar informe --usuario=<código do colaborador> (aparece no histórico do local do produto).';
	return op;
}

/** Banco de uma empresa só (o mesmo modo do demo): a rotina usa as conexões da API com este prefixo. */
function prepararBanco(op) {
	process.env.MULTI_EMPRESA = 'N';
	process.env.DB_PREFIX = op.prefixo;
	process.env.DB_HOST = op.host || process.env.DB_LOCAL_HOST || process.env.DB_HOST;
	if (op.porta) process.env.DB_PORT = op.porta;
}

async function executar(op, { log = console.log } = {}) {
	const local = require('../services/enderecamento/local_produto');
	const setores = op.setor > 0 ? [op.setor] : await local.setoresComEndereco();
	log(`Base ${op.prefixo}: ${setores.length} setor(es) de estoque com endereçamento. Modo: ${op.gravar ? 'GRAVAR' : 'simular (nada é gravado)'}.`);
	const total = { setores: setores.length, produtos: 0, mudancas: 0, alterados: 0 };
	for (const setor of setores) {
		const plano = await local.planejarSetor(setor);
		total.produtos += plano.produtos;
		total.mudancas += plano.mudancas.length;
		log(`\nSetor ${setor}: ${plano.produtos} produto(s) com endereço ativo; ${plano.mudancas.length} com o local diferente do endereço principal.`);
		for (const m of plano.mudancas.slice(0, op.exemplos)) {
			log(`  produto ${m.produto}: ${m.criaLinha ? '(sem linha no setor: cria zerada)' : JSON.stringify(m.antes)} → ${JSON.stringify(m.depois)}`);
		}
		if (plano.mudancas.length > op.exemplos) log(`  ... e mais ${plano.mudancas.length - op.exemplos}.`);
		if (op.gravar && plano.mudancas.length) {
			const r = await local.recalcularSetor(setor, { usuario: op.usuario });
			total.alterados += r.alterados;
			log(`  gravado: ${r.alterados} produto(s) com histórico.`);
		}
	}
	log(`\nTotal: ${total.produtos} produto(s) com endereço; ${total.mudancas} a corrigir${op.gravar ? `; ${total.alterados} gravado(s)` : '. Rode de novo com --gravar --usuario=N para gravar'}.`);
	return total;
}

if (require.main === module) {
	const op = lerOpcoes(process.argv.slice(2));
	if (op.erro) { console.error(op.erro); process.exit(1); }
	prepararBanco(op);
	executar(op).then(() => process.exit(0)).catch((e) => { console.error(e.message || e); process.exit(1); });
}

module.exports = { lerOpcoes, executar };
