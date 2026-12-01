const fs = require('fs');
const path = require('path');
const { CalculadoraImpostos } = require('./calculadora');
const { compararResultados } = require('./comparar');

/*
 * Despachante do cálculo de impostos: escolhe entre o serviço do SAX desktop e a CalculadoraImpostos (Node), por empresa.
 *
 *   IMPOSTOS_MOTOR (ou EMPRESA_<PREFIXO>_IMPOSTOS_MOTOR no .env, por empresa; não faz parte do .env.example de propósito)
 *     delphi    (padrão) só o serviço do desktop: comportamento de sempre
 *     comparar  o desktop responde; o Node calcula em segundo plano e as diferenças vão para logs/impostos_comparar.log
 *               (a resposta, o tempo e os erros do desktop não mudam; falha do Node nunca afeta a resposta)
 *     node      só o Node (a virar depois da aprovação do responsável fiscal e do período em "comparar")
 *
 * Plano: docs/plano_calculo_impostos.md (Fase 3). Piloto: cliente dp.
 */

const MODOS = ['delphi', 'comparar', 'node'];
const ARQUIVO_LOG = process.env.IMPOSTOS_COMPARAR_LOG || path.join(__dirname, '..', '..', 'logs', 'impostos_comparar.log');

function registrarEmArquivo(linha) {
	return fs.promises.mkdir(path.dirname(ARQUIVO_LOG), { recursive: true })
		.then(() => fs.promises.appendFile(ARQUIVO_LOG, `${JSON.stringify(linha)}\n`))
		.catch((e) => console.error('[impostos/comparar] não foi possível gravar o log:', e.message));
}

/**
 * @param {object} deps  injetável para teste
 * @param {(nome: string) => string} deps.config           lê IMPOSTOS_MOTOR da empresa da requisição
 * @param {() => string} deps.prefixo                      prefixo da empresa (só para o log)
 * @param {() => CalculadoraImpostos} deps.calculadora
 * @param {(linha: object) => Promise|void} deps.registrar
 */
function criarMotor(deps = {}) {
	const config = deps.config;
	const prefixo = deps.prefixo || (() => '');
	const calculadora = deps.calculadora || (() => new CalculadoraImpostos());
	const registrar = deps.registrar || registrarEmArquivo;

	function modo() {
		const m = String((config && config('IMPOSTOS_MOTOR')) || 'delphi').trim().toLowerCase();
		return MODOS.includes(m) ? m : 'delphi';
	}

	/**
	 * @param {object} params        corpo do POST de impostos
	 * @param {Function} chamarDelphi (params) => Promise<resultado do serviço do desktop>
	 */
	async function calcular(params, chamarDelphi) {
		const m = modo();
		if (m === 'node') return calculadora().calcularDocumento(params);
		if (m !== 'comparar') return chamarDelphi(params);

		const copia = JSON.parse(JSON.stringify(params));  // o desktop pode alterar/consumir o corpo; o Node trabalha numa cópia
		const emp = prefixo();
		const resposta = await chamarDelphi(params);        // erro do desktop segue para quem chamou, como sempre
		// Em segundo plano: não atrasa a resposta e nunca lança para fora.
		Promise.resolve()
			.then(() => calculadora().calcularDocumento(copia))
			.then((node) => {
				const r = compararResultados(resposta, node);
				return registrar({ quando: new Date().toISOString(), empresa: emp, resultado: r.iguais ? 'igual' : 'diferente', itens: (copia.produtos || []).length, diferencas: r.diferencas.slice(0, 40), total_diferencas: r.diferencas.length,
					entrada: { filial_id: copia.filial_id, cliente_id: copia.cliente_id, fornecedor_id: copia.fornecedor_id, codigo_transacao: copia.codigo_transacao, produtos: (copia.produtos || []).map((p) => ({ produto_id: p.produto_id, quantidade: p.quantidade, valor_unitario: p.valor_unitario, desconto: p.desconto })) } });
			})
			.catch((erro) => registrar({ quando: new Date().toISOString(), empresa: emp, resultado: 'erro_no_node', erro: String(erro && erro.message ? erro.message : erro), entrada: { filial_id: copia.filial_id, cliente_id: copia.cliente_id, produtos: (copia.produtos || []).length } }));
		return resposta;
	}

	return { calcular, modo };
}

module.exports = { criarMotor, MODOS };
