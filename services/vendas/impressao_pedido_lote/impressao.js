const http = require('http');
const b = require('../../financeiro/baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const consulta = require('./consulta');

/*
 * Impressão dos pedidos do lote: o HTML da configuração de impressão (gerado pelo serviço do SAX desktop, como o
 * FuncaoImprimirOrcaLote do desktop) e a marcação dos pedidos como impressos (cad_orca.IMPRESSO = 'S').
 */

const TEMPO_LIMITE = 30000;
const SIMULTANEOS = 3;

/** HTML de um pedido com a configuração de impressão (serviço /sax/imprimirPedido do SAX desktop). */
function htmlDoSax(codigo, configuracao, totais) {
	return new Promise((ok, falha) => {
		const caminho = `/sax/imprimirPedido?token=${encodeURIComponent(bancoEmpresa.config('API_TOKEN'))}&id=${Number(codigo)}`
			+ `&configuracao_impressao_id=${Number(configuracao)}&imprimir_totais=${totais ? 'True' : 'False'}`;
		const req = http.request({ host: bancoEmpresa.config('API_HOST'), port: bancoEmpresa.config('API_PORT'), path: caminho, method: 'GET' }, (res) => {
			res.setEncoding('utf8');
			let dados = '';
			res.on('data', (parte) => { dados += parte; });
			res.on('end', () => {
				if (res.statusCode >= 400) return falha(new Error(`o MaestriaTech respondeu ${res.statusCode}`));
				// O serviço devolve o HTML puro ou um JSON de erro ({ erro, mensagem })
				try {
					const json = JSON.parse(dados);
					if (json && typeof json === 'object' && (json.erro || json.mensagem)) return falha(new Error(json.mensagem || 'erro do MaestriaTech'));
					if (typeof json === 'string') return ok(json);
				} catch (e) { /* não é JSON: é o HTML */ }
				return dados.trim() ? ok(dados) : falha(new Error('o MaestriaTech não devolveu a impressão'));
			});
		});
		req.setTimeout(TEMPO_LIMITE, () => req.destroy(new Error(`sem resposta do MaestriaTech em ${TEMPO_LIMITE / 1000} s`)));
		req.on('error', falha);
		req.end();
	});
}

/**
 * HTML de cada pedido (no máximo SIMULTANEOS chamadas ao SAX por vez), na ordem da lista:
 * { documentos: [{ pedido, html }], falhas: [{ pedido, motivo }] }. Um pedido que falha não impede os outros.
 */
async function htmlDosPedidos(codigos, configuracao, totais) {
	const resultados = new Array(codigos.length);
	let proximo = 0;
	async function trabalhador() {
		while (proximo < codigos.length) {
			const i = proximo++;
			try {
				resultados[i] = { pedido: codigos[i], html: await htmlDoSax(codigos[i], configuracao, totais) };
			} catch (erro) {
				resultados[i] = { pedido: codigos[i], motivo: erro.message };
			}
		}
	}
	await Promise.all(Array.from({ length: Math.min(SIMULTANEOS, codigos.length) }, trabalhador));
	return { documentos: resultados.filter((r) => r.html), falhas: resultados.filter((r) => !r.html).map(({ pedido, motivo }) => ({ pedido, motivo })) };
}

/**
 * Marca os pedidos como impressos (como o AtualizaImpressao do desktop). Devolve os que mudaram de "não impresso" para
 * "impresso" (os já impressos ficam como estão e não geram log). Banco sem a coluna IMPRESSO: nada a marcar.
 */
async function marcar(codigos) {
	const e = await consulta.estrutura();
	if (!e.tem('IMPRESSO') || !codigos.length) return [];
	return b.emTransacao(null, async (tr) => {
		const antes = await consulta.impressos(codigos, tr);
		const mudam = codigos.filter((c) => antes.get(c) === 'N');
		if (mudam.length) await b.executar(`UPDATE ${b.PRI()}.cad_orca SET IMPRESSO = 'S' WHERE CODIGO IN (:mudam)`, { mudam }, tr);
		return mudam;
	});
}

module.exports = { htmlDoSax, htmlDosPedidos, marcar };
