const b = require('../../financeiro/baixa/banco');
const servicoPrecos = require('../../precos');
const regras = require('./regras');
const consulta = require('./consulta');
const cat = require('./catalogo');

/*
 * Gravação dos serviços (CadServicos.SpeedButton3Click e a exclusão de Servicos.SpeedButton1Click), numa transação.
 *   - código do serviço novo pelo próprio INSERT (o desktop procurava o último com os mesmos campos);
 *   - modelo conferido no cadastro e a marca vem do modelo (oficina);
 *   - custo médio alterado: recalcula o custo dos produtos que usam o serviço na estrutura (com_serv) e os preços
 *     deles, em cascata, como o AtualizarCustoComposto do desktop (o parâmetro ATUALIZAR_CUSTO_MEDIO_SERVICO manda
 *     para a fila do serviço do SAX);
 *   - exclusão tudo ou nada, conferindo todas as tabelas de uso; os fornecedores vinculados saem junto.
 */

const PUB = () => cat.PUB();
const PRI = () => cat.PRI();

async function conferirVinculos(c, antes, t) {
	const problemas = [];
	const existe = async (sql, repl) => (await b.consultar(sql, repl, t)).length > 0;
	if (!(antes && antes.GRUPO === c.GRUPO) && !await existe(`SELECT 1 FROM ${PUB()}.cad_sgru WHERE CODIGO = :g`, { g: c.GRUPO })) problemas.push(`Grupo ${c.GRUPO} não encontrado.`);
	if (c.TIPO_SERV && !(antes && Number(antes.TIPO_SERV) === c.TIPO_SERV) && !await existe(`SELECT 1 FROM ${PUB()}.tipos_serv WHERE CODIGO = :t`, { t: c.TIPO_SERV })) problemas.push(`Tipo de serviço ${c.TIPO_SERV} não encontrado.`);
	if (c.MODELO) {
		const [m] = await b.consultar(`SELECT MARCA marca FROM ${PUB()}.cad_mode WHERE CODIGO = :m`, { m: c.MODELO }, t).catch(() => []);
		if (!m) problemas.push(`Modelo ${c.MODELO} não encontrado.`);
		else c.MARCA = Number(m.marca) || 0; // a marca é a do modelo (ConsultaModeloVeic do desktop)
	} else if (c.MARCA && !await existe(`SELECT 1 FROM ${PUB()}.cad_marc WHERE CODIGO = :m`, { m: c.MARCA }).catch(() => false)) {
		problemas.push(`Marca ${c.MARCA} não encontrada.`);
	}
	if (await consulta.oficina() && !c.MARCA) problemas.push('O modelo escolhido não tem marca: corrija o cadastro do modelo (a oficina exige a marca).');
	// Descrição repetida: só quando ela muda (há bancos com muitas repetidas antigas)
	if (!antes || String(antes.APLICACAO || '').trim().toLowerCase() !== c.APLICACAO.toLowerCase()) {
		const [rep] = await b.consultar(`SELECT CODIGO codigo FROM ${PUB()}.cad_serv WHERE LOWER(TRIM(APLICACAO)) = LOWER(:d) AND CODIGO <> :c LIMIT 1`, { d: c.APLICACAO, c: antes ? antes.CODIGO : 0 }, t);
		if (rep) problemas.push(`Já existe o serviço ${rep.codigo} com esta descrição.`);
	}
	if (problemas.length) throw regras.erro(problemas.some((p) => p.startsWith('Já existe')) && problemas.length === 1 ? 409 : 422, problemas.length === 1 ? problemas[0] : 'Revise o serviço.', problemas);
}

/**
 * Grava (novo sem `codigo`). `corpo` pode ser parcial na alteração (o que não vem fica como está).
 * Devolve { antes, depois, custo } — custo: resultado do recálculo dos produtos compostos, quando o custo médio mudou.
 */
async function gravar(codigo, corpo, { usuario = 0 } = {}) {
	const oficina = await consulta.oficina();
	return b.emTransacao(null, async (t) => {
		const gravado = codigo ? await consulta.bruta(codigo, t, { travar: true }) : null;
		if (codigo && !gravado) throw regras.erro(404, `Serviço ${codigo} não encontrado.`);
		const c = regras.normalizar(corpo, gravado ? consulta.basico(gravado) : null, { oficina });
		await conferirVinculos(c, gravado, t);
		let id = Number(codigo) || 0;
		const colunas = Object.keys(c);
		if (gravado) {
			await b.executar(`UPDATE ${PUB()}.cad_serv SET ${colunas.map((k) => `${k} = :${k}`).join(', ')} WHERE CODIGO = :id`, { ...c, id }, t);
		} else {
			id = Number(await b.inserir(`INSERT INTO ${PUB()}.cad_serv (${colunas.join(', ')}, DATA_CADASTRO) VALUES (${colunas.map((k) => `:${k}`).join(', ')}, CURDATE())`, c, t));
		}
		let custo = null;
		if (gravado && Math.abs(Number(gravado.CUSTO_MEDIO) - c.CUSTO_MEDIO) > 1e-7) {
			custo = await servicoPrecos.custoMedio.atualizarCompostos(id, { transaction: t, usuario, tipo: 'S' });
		}
		return { antes: gravado ? consulta.basico(gravado) : null, depois: consulta.basico(await consulta.bruta(id, t)), custo };
	});
}

async function alvos(ids, t) {
	const lista = [...new Set(ids.map(Number).filter((n) => n > 0))];
	if (!lista.length) throw regras.erro(422, 'Escolha ao menos um serviço.');
	const saida = [];
	for (const id of lista) {
		const l = await consulta.bruta(id, t, { travar: true });
		if (!l) throw regras.erro(404, `Serviço ${id} não encontrado.`);
		saida.push(l);
	}
	return saida;
}

/** Exclui (tudo ou nada): recusa os que têm movimento. Devolve os excluídos (para o log). */
async function excluir(ids) {
	return b.emTransacao(null, async (t) => {
		const lista = await alvos(ids, t);
		const problemas = [];
		for (const l of lista) {
			const texto = consulta.textoUsos(await consulta.usos(l.CODIGO, t));
			if (texto) problemas.push(`${l.CODIGO} - ${String(l.APLICACAO).trim()}: está em ${texto}. Para tirá-lo de uso, inative-o.`);
		}
		if (problemas.length) throw regras.erro(409, problemas.length === 1 ? `Não é possível excluir o serviço ${problemas[0]}` : 'Nenhum serviço foi excluído: alguns têm movimento.', problemas);
		const codigos = lista.map((l) => Number(l.CODIGO));
		await b.executar(`DELETE FROM ${PRI()}.for_serv WHERE SERVICO IN (:codigos)`, { codigos }, t).catch(() => 0);
		await b.executar(`DELETE FROM ${PUB()}.cad_serv WHERE CODIGO IN (:codigos)`, { codigos }, t);
		return lista.map(consulta.basico);
	});
}

/** Inativa ou reativa (tudo ou nada). Devolve [{ antes, depois }] dos que mudaram. */
async function mudarSituacao(ids, ativo) {
	return b.emTransacao(null, async (t) => {
		const lista = await alvos(ids, t);
		const feitas = [];
		for (const l of lista) {
			if ((l.ATIVO === 'N' ? 'N' : 'S') === ativo) continue;
			await b.executar(`UPDATE ${PUB()}.cad_serv SET ATIVO = :ativo WHERE CODIGO = :id`, { ativo, id: l.CODIGO }, t);
			feitas.push({ antes: consulta.basico(l), depois: { ...consulta.basico(l), ativo } });
		}
		return feitas;
	});
}

module.exports = { gravar, excluir, mudarSituacao };
