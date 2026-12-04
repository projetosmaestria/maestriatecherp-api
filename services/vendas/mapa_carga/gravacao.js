const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const consulta = require('./consulta');

/*
 * Gravação dos mapas de carga (MapaCarga.pas e CadMapaCarga.pas do desktop), cada ação numa transação. Diferenças de
 * propósito:
 *   - o pedido que já está em outro mapa é recusado (409); o desktop só o escondia da grid, e o mesmo pedido aberto em
 *     duas telas ia para os dois mapas;
 *   - responsável, vendedor, transportadora (fornecedor de atividade "P"), veículo da transportadora e características
 *     são conferidos no banco; o desktop trocava o código inválido por zero sem avisar;
 *   - a sequência de entrega é a ordem da lista de pedidos (1, 2, 3...), sem buracos nem repetidos;
 *   - o código do mapa novo vem do INSERT (o desktop procurava o último mapa com os mesmos dados);
 *   - excluir confere a situação antes da permissão, como o desktop, e apaga o mapa e os pedidos juntos.
 */

// Data e hora local da API, como o desktop grava (o NOW() do servidor MySQL está em UTC)
const agora = () => { const a = b.agora(); return `${a.data} ${a.hora}`; };

/** Confere no banco os cadastros apontados pelo mapa. Lança 422 com todos os problemas. */
async function conferirCadastros(tr, c) {
	const p = [];
	const existe = async (sql, repl) => (await b.consultar(sql, repl, tr)).length > 0;
	if (!await existe(`SELECT 1 FROM ${b.PUB()}.cad_vend WHERE CODIGO = :c`, { c: c.RESPONSAVEL })) p.push(`Responsável ${c.RESPONSAVEL} não encontrado.`);
	if (c.VENDEDOR && !await existe(`SELECT 1 FROM ${b.PUB()}.cad_vend WHERE CODIGO = :c`, { c: c.VENDEDOR })) p.push(`Vendedor ${c.VENDEDOR} não encontrado.`);
	if (c.TRANSPORTADORA && !await existe(`SELECT 1 FROM ${b.PUB()}.cad_forn WHERE CODIGO = :c AND ATIV_EMPR = 'P'`, { c: c.TRANSPORTADORA })) {
		p.push(`Transportadora ${c.TRANSPORTADORA} não encontrada (o fornecedor precisa ter a atividade "Prestadora de serviços", como no MaestriaTech desktop).`);
	}
	if (c.VEICULO && !await existe(`SELECT 1 FROM ${b.PUB()}.cad_veic WHERE CODIGO = :v AND TRANSPORTADORA = :t`, { v: c.VEICULO, t: c.TRANSPORTADORA })) {
		p.push('O veículo escolhido não é da transportadora do mapa.');
	}
	for (const [coluna, tipo, rotulo] of [['CARACTERISTICA_PESO', 'PESO', 'de peso'], ['CARACTERISTICA_VOLUME', 'VOLUME', 'de volume']]) {
		if (c[coluna] && !await existe(`SELECT 1 FROM ${b.PUB()}.caracteristicas WHERE CODIGO = :c AND UTILIZADA_CALCULO_${tipo} = 'S'`, { c: c[coluna] })) {
			p.push(`Característica ${rotulo} ${c[coluna]} não encontrada.`);
		}
	}
	if (p.length) throw regras.erro(422, p.join(' '), p);
}

/** Liga ao mapa exatamente os pedidos da lista, na ordem (sequência 1, 2, 3...). Devolve { incluidos, retirados }. */
async function definirPedidos(tr, codigo, pedidos) {
	const e = await consulta.estrutura(tr);
	const achados = new Set((await b.consultar(`SELECT CODIGO AS c FROM ${b.PRI()}.cad_orca WHERE CODIGO IN (:pedidos) FOR UPDATE`, { pedidos }, tr)).map((x) => Number(x.c)));
	const faltam = pedidos.filter((n) => !achados.has(n));
	if (faltam.length) throw regras.erro(422, `Pedido(s) ${faltam.join(', ')} não encontrado(s).`);
	const emOutro = await b.consultar(`SELECT PEDIDO AS pedido, MAPA AS mapa FROM ${b.PRI()}.pedido_mapa_carga WHERE PEDIDO IN (:pedidos) AND MAPA <> :codigo ORDER BY PEDIDO`,
		{ pedidos, codigo }, tr);
	if (emOutro.length) throw regras.erro(409, `Já estão em outro mapa de carga: ${emOutro.map((x) => `${x.pedido} (mapa ${x.mapa})`).join(', ')}.`);
	const atuais = (await b.consultar(`SELECT PEDIDO AS p FROM ${b.PRI()}.pedido_mapa_carga WHERE MAPA = :codigo`, { codigo }, tr)).map((x) => Number(x.p));
	await b.executar(`DELETE FROM ${b.PRI()}.pedido_mapa_carga WHERE MAPA = :codigo`, { codigo }, tr);
	const valores = pedidos.map((pedido, i) => (e.sequencia ? `(${pedido}, ${codigo}, ${i + 1})` : `(${pedido}, ${codigo})`));
	for (let i = 0; i < valores.length; i += 500) {
		await b.executar(`INSERT INTO ${b.PRI()}.pedido_mapa_carga (PEDIDO, MAPA${e.sequencia ? ', SEQUENCIA' : ''}) VALUES ${valores.slice(i, i + 500).join(', ')}`, {}, tr);
	}
	return { incluidos: pedidos.filter((p) => !atuais.includes(p)), retirados: atuais.filter((p) => !pedidos.includes(p)) };
}

/** Grava o mapa (novo sem `codigo`). Devolve { antes, depois, pedidos: { incluidos, retirados } } (para o log). */
async function gravar(codigo, dados) {
	const mapa = regras.normalizar(dados);
	return b.emTransacao(null, async (tr) => {
		const e = await consulta.estrutura(tr);
		const gravado = codigo ? await consulta.bruta(codigo, tr, { travar: true }) : null;
		if (codigo && !gravado) throw regras.erro(404, `Mapa de carga ${codigo} não encontrado.`);
		if (gravado) regras.exigir('alterar', gravado);
		await conferirCadastros(tr, mapa.colunas);
		const antes = gravado ? await consulta.ler(codigo, tr) : null;
		const colunas = Object.keys(mapa.colunas).filter((k) => e.colunas.has(k));
		const valores = Object.fromEntries(colunas.map((k) => [k, mapa.colunas[k]]));
		let id = gravado ? Number(gravado.CODIGO) : 0;
		if (gravado) {
			await b.executar(`UPDATE ${b.PRI()}.mapa_carga SET ${colunas.map((k) => `\`${k}\` = :${k}`).join(', ')} WHERE CODIGO = :id`, { ...valores, id }, tr);
		} else {
			id = Number(await b.inserir(`INSERT INTO ${b.PRI()}.mapa_carga (${colunas.map((k) => `\`${k}\``).join(', ')}, DATA_HORA_CADASTRO, SITUACAO)
				VALUES (${colunas.map((k) => `:${k}`).join(', ')}, :agora, 'A')`, { ...valores, agora: agora() }, tr));
		}
		const pedidos = await definirPedidos(tr, id, mapa.pedidos);
		return { antes, depois: await consulta.ler(id, tr), pedidos };
	});
}

/**
 * Muda a situação do mapa (Alterar situação para... do desktop): 'entregar' (Entregue) ou 'aguardar' (Aguardando).
 * Ao entregar, com o parâmetro "separar caixas da expedição" ligado, exige as caixas separadas, e tira os pedidos do
 * mapa de qualquer outro mapa aguardando entrega. Devolve { antes, depois, retirados } (para o log).
 */
async function mudarSituacao(codigo, acao) {
	if (!['entregar', 'aguardar'].includes(acao)) throw regras.erro(422, 'Ação inválida.');
	return b.emTransacao(null, async (tr) => {
		const mapa = await consulta.bruta(codigo, tr, { travar: true });
		if (!mapa) throw regras.erro(404, `Mapa de carga ${codigo} não encontrado.`);
		regras.exigir(acao, mapa);
		let retirados = [];
		if (acao === 'entregar') {
			const par = await consulta.parametros(tr);
			if (par.separar_caixas && mapa.SIT_SEPAR !== 'I') throw regras.erro(409, 'Você deve separar as caixas para alterar a situação desse mapa de carga (no MaestriaTech desktop).');
			await b.executar(`UPDATE ${b.PRI()}.mapa_carga SET SITUACAO = 'E' WHERE CODIGO = :codigo`, { codigo }, tr);
			// Entregue1Click: o pedido entregue sai de qualquer outro mapa ainda aguardando entrega
			const pedidos = (await b.consultar(`SELECT PEDIDO AS p FROM ${b.PRI()}.pedido_mapa_carga WHERE MAPA = :codigo`, { codigo }, tr)).map((x) => Number(x.p));
			if (pedidos.length) {
				retirados = await b.consultar(`SELECT pm.PEDIDO AS pedido, pm.MAPA AS mapa FROM ${b.PRI()}.pedido_mapa_carga pm JOIN ${b.PRI()}.mapa_carga m ON m.CODIGO = pm.MAPA
					WHERE pm.PEDIDO IN (:pedidos) AND pm.MAPA <> :codigo AND m.SITUACAO = 'A'`, { pedidos, codigo }, tr);
				if (retirados.length) {
					await b.executar(`DELETE pm FROM ${b.PRI()}.pedido_mapa_carga pm JOIN ${b.PRI()}.mapa_carga m ON m.CODIGO = pm.MAPA
						WHERE pm.PEDIDO IN (:pedidos) AND pm.MAPA <> :codigo AND m.SITUACAO = 'A'`, { pedidos, codigo }, tr);
				}
			}
		} else {
			await b.executar(`UPDATE ${b.PRI()}.mapa_carga SET SITUACAO = 'A' WHERE CODIGO = :codigo`, { codigo }, tr);
		}
		return { antes: mapa, depois: await consulta.bruta(codigo, tr), retirados: retirados.map((x) => ({ pedido: Number(x.pedido), mapa: Number(x.mapa) })) };
	});
}

/** Exclui os mapas (tudo ou nada): só os que estão aguardando entrega, com os pedidos ligados. Devolve os excluídos (para o log). */
async function excluir(codigos) {
	const lista = [...new Set(codigos.map(Number).filter((n) => n > 0))];
	if (!lista.length) throw regras.erro(422, 'Escolha ao menos um mapa de carga.');
	return b.emTransacao(null, async (tr) => {
		const alvos = [];
		for (const codigo of lista) {
			const bruto = await consulta.bruta(codigo, tr, { travar: true });
			if (!bruto) throw regras.erro(404, `Mapa de carga ${codigo} não encontrado.`);
			regras.exigir('excluir', bruto);
			alvos.push(await consulta.ler(codigo, tr));
		}
		for (const r of alvos) {
			await b.executar(`DELETE FROM ${b.PRI()}.pedido_mapa_carga WHERE MAPA = :c`, { c: r.codigo }, tr);
			await b.executar(`DELETE FROM ${b.PRI()}.mapa_carga WHERE CODIGO = :c`, { c: r.codigo }, tr);
		}
		return alvos;
	});
}

module.exports = { gravar, mudarSituacao, excluir, definirPedidos, conferirCadastros };
