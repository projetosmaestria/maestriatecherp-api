const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const consulta = require('./consulta');
const ibge = require('./ibge');
const cat = require('./catalogo');

/*
 * Gravação das localidades (CadLocalidade.btnGravarClick e Localidades.btnExcluirClick do desktop), em transação.
 * Diferenças de propósito:
 *   - o código IBGE não se repete (o desktop só conferia nome + estado) e precisa começar pelo código do estado; com
 *     internet, é conferido na lista oficial;
 *   - a exclusão confere onde o município é usado (o desktop apagava por código IBGE sem conferir nada) e o EXTERIOR
 *     (9999999) não sai;
 *   - a "Conferência com o IBGE" inclui os municípios que faltam, corrige nomes e marca as capitais, com prévia.
 */

const PUB = () => cat.PUB();
const sinc = (est) => (est.sincronizado ? ', SINCRONIZADO = 0' : '');

async function estadoPorSigla(t, sigla) {
	const [e] = await b.consultar(`SELECT CODIGO, SIGLA FROM ${PUB()}.estados WHERE SIGLA = :sigla`, { sigla: String(sigla || '').toUpperCase() }, t);
	return e || null;
}

/** Confere o código na lista do IBGE quando ela está disponível. Devolve o nome oficial ou null (sem internet). */
async function conferirNoIbge(codigo, uf) {
	let lista;
	try { lista = await ibge.lista(); } catch (e) { return null; }
	const oficial = lista.find((m) => m.ibge === codigo);
	if (!oficial) throw regras.erro(422, `O código ${codigo} não está na lista de municípios do IBGE. Use "Buscar no IBGE" para achar o código pelo nome.`);
	if (oficial.uf !== uf) throw regras.erro(422, `O código ${codigo} é de ${oficial.nome}/${oficial.uf}, não de um município de ${uf}.`);
	return regras.maiusculas(oficial.nome);
}

/** Grava (nova sem `id`). Devolve { antes, depois, aviso } no formato da tela (para o log). */
async function gravar(id, dados) {
	const novo = !id;
	const est = await consulta.estrutura();
	const estado = novo ? await estadoPorSigla(null, dados.uf) : null;
	const c = regras.normalizar(dados, { novo, ufCodigo: estado ? estado.CODIGO : null, temDistancia: est.distancia });
	let aviso = '';
	if (novo) {
		const oficial = await conferirNoIbge(c.CODIGO_IBGE, estado.SIGLA);
		if (oficial === null) aviso = 'A lista do IBGE não pôde ser consultada agora: o código foi conferido só pelo formato.';
		else if (regras.comparavel(oficial) !== regras.comparavel(c.NOME)) aviso = `Pelo IBGE, o nome oficial do código ${c.CODIGO_IBGE} é ${oficial}.`;
	}
	return b.emTransacao(null, async (t) => {
		if (!novo) {
			const gravada = await consulta.bruta(id, t, { travar: true });
			if (!gravada) throw regras.erro(404, `Localidade ${id} não encontrada.`);
			await b.executar(`UPDATE ${PUB()}.municipios SET CAPITAL_INTERIOR = :CAPITAL_INTERIOR${est.distancia ? ', DISTANCIA_KM = :DISTANCIA_KM' : ''}${sinc(est)} WHERE ID = :id`,
				{ ...c, id: Number(id) }, t);
			return { antes: consulta.basico(gravada), depois: consulta.basico(await consulta.bruta(id, t)), aviso };
		}
		const [repetida] = await b.consultar(`SELECT m.ID, m.NOME, e.SIGLA ${cat.FROM()} WHERE m.CODIGO_IBGE = :ibge OR (m.NOME = :nome AND m.UF = :uf)
			OR (m.UF = :uf AND m.CODIGO = :codigo AND m.DIGITO = :digito) LIMIT 1`,
		{ ibge: c.CODIGO_IBGE, nome: c.NOME, uf: c.UF, codigo: c.CODIGO, digito: c.DIGITO }, t);
		if (repetida) throw regras.erro(409, `Já existe a localidade ${repetida.NOME}/${repetida.SIGLA || estado.SIGLA} com este nome ou código (nº ${repetida.ID}).`, { repetida: Number(repetida.ID) });
		const colunas = ['UF', 'CODIGO', 'DIGITO', 'NOME', 'CODIGO_IBGE', 'CAPITAL_INTERIOR', ...(est.distancia ? ['DISTANCIA_KM'] : [])];
		const novoId = Number(await b.inserir(`INSERT INTO ${PUB()}.municipios (${colunas.join(', ')}) VALUES (${colunas.map((k) => `:${k}`).join(', ')})`, c, t));
		return { antes: null, depois: consulta.basico(await consulta.bruta(novoId, t)), aviso };
	});
}

/** Exclui (tudo ou nada). Devolve as excluídas (para o log). */
async function excluir(ids) {
	const lista = [...new Set(ids.map(Number).filter((n) => n > 0))];
	if (!lista.length) throw regras.erro(422, 'Escolha ao menos uma localidade.');
	// O uso é conferido antes da transação (as consultas rodam em paralelo; cada uma em sua conexão)
	const alvos = [];
	const problemas = [];
	for (const id of lista) {
		const l = await consulta.bruta(id);
		if (!l) throw regras.erro(404, `Localidade ${id} não encontrada.`);
		const nome = `${l.NOME}/${l.SIGLA || '?'}`;
		if (l.CODIGO_IBGE === regras.IBGE_EXTERIOR) problemas.push(`${nome}: é o código do exterior usado nas notas fiscais.`);
		else {
			const u = await consulta.uso(l.CODIGO_IBGE);
			if (u.length) problemas.push(`${nome}: o código IBGE ${l.CODIGO_IBGE} está em ${u.map((x) => x.toLowerCase()).join(', ')}.`);
		}
		alvos.push(consulta.basico(l));
	}
	if (problemas.length) {
		throw regras.erro(409, problemas.length === 1 ? `Não é possível excluir ${problemas[0]}` : 'Nenhuma localidade foi excluída: algumas estão em uso.', problemas);
	}
	return b.emTransacao(null, async (t) => {
		for (const l of alvos) await b.executar(`DELETE FROM ${PUB()}.municipios WHERE ID = :id`, { id: l.id }, t);
		return alvos;
	});
}

/** Plano da conferência com o IBGE (só leitura). */
async function previaConferencia() {
	return regras.planejarConferencia(await consulta.todas(), await ibge.lista());
}

/**
 * Aplica o que a tela marcou: { incluir: [ibge], nomes: [id], capitais: [id] }, sempre refeito sobre o plano atual
 * (o que já não está no plano é ignorado). Os que esbarram na chave interna antiga (UF + código + dígito) ficam de fora
 * e voltam em `nao_incluidos`. Devolve { incluidos, nomes, capitais, nao_incluidos }.
 */
async function aplicarConferencia(escolha = {}) {
	const oficiais = await ibge.lista();
	const est = await consulta.estrutura();
	return b.emTransacao(null, async (t) => {
		const plano = regras.planejarConferencia(await consulta.todas(t), oficiais);
		const escolhidos = (lista) => new Set((Array.isArray(lista) ? lista : []).map(String));
		const [querIncluir, querNomes, querCapitais] = [escolhidos(escolha.incluir), escolhidos(escolha.nomes), escolhidos(escolha.capitais)];
		const incluir = plano.faltam.filter((f) => querIncluir.has(f.ibge));
		const nomes = plano.nomes.filter((n) => querNomes.has(String(n.id)));
		const capitais = plano.capitais.filter((c) => querCapitais.has(String(c.id)));
		const naoIncluidos = [];
		const incluidos = [];
		for (const f of incluir) {
			const k = regras.chave(f.ibge);
			const [ocupada] = await b.consultar(`SELECT ID, NOME FROM ${PUB()}.municipios WHERE UF = :UF AND CODIGO = :CODIGO AND DIGITO = :DIGITO`, k, t);
			if (ocupada) { naoIncluidos.push({ ...f, motivo: `a chave interna ${f.ibge} já é da localidade ${ocupada.ID} - ${ocupada.NOME} (cadastrada à mão com outro código): confira essa localidade` }); continue; }
			const colunas = { ...k, NOME: f.nome.slice(0, regras.LIMITE_NOME), CODIGO_IBGE: f.ibge, CAPITAL_INTERIOR: f.capital ? 'CAPITAL' : 'INTERIOR' };
			const id = Number(await b.inserir(`INSERT INTO ${PUB()}.municipios (${Object.keys(colunas).join(', ')}) VALUES (${Object.keys(colunas).map((x) => `:${x}`).join(', ')})`, colunas, t));
			incluidos.push({ id, ...f });
		}
		for (const n of nomes) await b.executar(`UPDATE ${PUB()}.municipios SET NOME = :nome${sinc(est)} WHERE ID = :id`, { nome: n.oficial.slice(0, regras.LIMITE_NOME), id: n.id }, t);
		for (const c of capitais) await b.executar(`UPDATE ${PUB()}.municipios SET CAPITAL_INTERIOR = :para${sinc(est)} WHERE ID = :id`, c, t);
		return { incluidos, nomes, capitais, nao_incluidos: naoIncluidos, distancia: est.distancia };
	});
}

module.exports = { gravar, excluir, previaConferencia, aplicarConferencia };
