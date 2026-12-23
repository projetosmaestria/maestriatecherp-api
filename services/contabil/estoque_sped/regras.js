/*
 * Estoque do bloco K: contas sem banco (docs/sped_fiscal/bloco_k.md).
 *
 * Mercadoria em poder de terceiros (mvto_saldos): E/S do saldo é escolha do cadastro da transação e muda de cliente para
 * cliente. Por isso vale o sentido da nota (entrou ou saiu da empresa) e o CFOP, que diz de quem é a mercadoria; em CFOP
 * sem essa informação (x.949) e no acerto manual, decide o saldo do cliente ou fornecedor: recebeu mais do que mandou, é
 * dele; mandou mais, é da empresa.
 * O estoque do setor pode ou não ter mudado com a nota. O próprio em poder da empresa sai certo nos dois casos:
 *   mercadoria da empresa: + movimento − o que a nota já mudou no estoque;  de terceiros: − o que a nota mudou no estoque.
 */

const n = (v) => Number(v) || 0;
const r3 = (v) => { const x = Math.round((n(v) + Math.sign(n(v)) * 1e-9) * 1000) / 1000; return x === 0 ? 0 : x; };
const TIPOS_ESTOQUE = { PROPRIO: 'Próprio, na empresa', PROPRIO_COM_TERCEIROS: 'Próprio, com terceiros', DE_TERCEIROS: 'De terceiros, na empresa' };
const IND_EST = { PROPRIO: '0', PROPRIO_COM_TERCEIROS: '1', DE_TERCEIROS: '2' };

// Três últimos algarismos do CFOP. Remessa: a mercadoria é de quem manda. Retorno: é de quem recebe.
const REMESSA = new Set(['901', '905', '908', '912', '915', '917', '920', '924', '934']);
const RETORNO = new Set(['902', '903', '906', '907', '909', '913', '916', '918', '919', '921', '925']);
const DA_EMPRESA = new Set(['904', '914']); // venda fora do estabelecimento e exposição ou feira: só existem com mercadoria própria

/** 'EMPRESA' | 'TERCEIRO' | null (o CFOP não diz). sentido = E (entrou na empresa) | S (saiu). */
function donoPeloCfop(cfop, sentido) {
	const fim = String(cfop ?? '').replace(/\D/g, '').slice(1);
	if (DA_EMPRESA.has(fim)) return 'EMPRESA';
	if (REMESSA.has(fim)) return sentido === 'S' ? 'EMPRESA' : 'TERCEIRO';
	if (RETORNO.has(fim)) return sentido === 'E' ? 'EMPRESA' : 'TERCEIRO';
	return null;
}

const chave = (l) => `${l.produto}|${l.tipo_estoque}|${l.participante}`;

/**
 * movimentos = [{ produto, participante ('C1'/'F2'), sentido E|S, quantidade, no_estoque (com sinal), cfop }].
 * Devolve { ajuste: Map produto → quanto somar ao estoque próprio, saldos: [{ produto, tipo_estoque, participante, quantidade }] }.
 */
function separarTerceiros(movimentos) {
	const ajuste = new Map();
	const saldos = new Map();
	const semDono = new Map();
	const ajustar = (produto, q) => ajuste.set(produto, n(ajuste.get(produto)) + q);
	const somar = (produto, tipo_estoque, participante, q) => {
		const l = { produto, tipo_estoque, participante, quantidade: 0 };
		const k = chave(l);
		if (!saldos.has(k)) saldos.set(k, l);
		saldos.get(k).quantidade += q;
	};
	for (const m of movimentos) {
		const q = (m.sentido === 'E' ? 1 : -1) * n(m.quantidade);
		const e = n(m.no_estoque);
		const dono = donoPeloCfop(m.cfop, m.sentido);
		if (dono === 'EMPRESA') { ajustar(m.produto, q - e); somar(m.produto, 'PROPRIO_COM_TERCEIROS', m.participante, -q); }
		else if (dono === 'TERCEIRO') { ajustar(m.produto, -e); somar(m.produto, 'DE_TERCEIROS', m.participante, q); }
		else {
			const k = `${m.produto}|${m.participante}`;
			if (!semDono.has(k)) semDono.set(k, { produto: m.produto, participante: m.participante, saldo: 0, no_estoque: 0 });
			const s = semDono.get(k);
			s.saldo += q;
			s.no_estoque += e;
		}
	}
	for (const s of semDono.values()) {
		ajustar(s.produto, Math.min(s.saldo, 0) - s.no_estoque);
		if (s.saldo > 0) somar(s.produto, 'DE_TERCEIROS', s.participante, s.saldo);
		if (s.saldo < 0) somar(s.produto, 'PROPRIO_COM_TERCEIROS', s.participante, -s.saldo);
	}
	return { ajuste, saldos: [...saldos.values()] };
}

/**
 * Saldos do fim do mês. proprios = Map produto → quantidade nos setores da empresa (ou no inventário); ajustar = false no
 * inventário, que já é só o que é da empresa e está nela. tipos = Map produto → TIPO_ITEM, só os do bloco K.
 */
function montarSaldos({ proprios, movimentos, tipos, ajustar = true }) {
	const { ajuste, saldos } = separarTerceiros(movimentos.filter((m) => tipos.has(m.produto)));
	const produtos = new Set([...proprios.keys(), ...(ajustar ? ajuste.keys() : [])]);
	const linhas = [...produtos].filter((p) => tipos.has(p))
		.map((p) => ({ produto: p, tipo_estoque: 'PROPRIO', participante: '', quantidade: n(proprios.get(p)) + (ajustar ? n(ajuste.get(p)) : 0) }));
	return [...linhas, ...saldos].map((l) => ({ ...l, tipo_item: tipos.get(l.produto), quantidade: r3(l.quantidade) })).filter((l) => l.quantidade !== 0);
}

/**
 * Diferenças entre o que foi informado e o saldo da mesma data calculado agora. Negativo não vai no arquivo: vale zero
 * dos dois lados. Só produtos que hoje são do bloco K (tipos).
 */
function compararSaldos(informados, atuais, tipos) {
	const mapa = new Map();
	const por = (l, campo) => {
		const k = chave(l);
		if (!mapa.has(k)) mapa.set(k, { produto: l.produto, tipo_estoque: l.tipo_estoque, participante: l.participante, informada: 0, atual: 0 });
		mapa.get(k)[campo] += n(l.quantidade);
	};
	informados.forEach((l) => por(l, 'informada'));
	atuais.forEach((l) => por(l, 'atual'));
	return [...mapa.values()].filter((l) => tipos.has(l.produto))
		.map((l) => ({ ...l, tipo_item: tipos.get(l.produto), informada: r3(Math.max(0, l.informada)), atual: r3(Math.max(0, l.atual)) }))
		.filter((l) => l.informada !== l.atual);
}

/* Bloco K por divisão do CNAE (Ajuste SINIEF 02/09, cláusula terceira, § 7º): completo nas listadas, saldos nas demais
   indústrias (10 a 32) e nos atacadistas (462 a 469). */
const CNAE_COMPLETO = ['10', '11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '21', '22', '23', '24', '25', '26', '27', '28', '291', '292', '293', '294', '295', '30', '31', '32'];

/** { leiaute, texto } sugeridos pelo CNAE e pelo regime da empresa. */
function sugerirLeiaute({ cnae, simples }) {
	if (simples) return { leiaute: 'NAO_GERA', texto: 'Empresa do Simples Nacional: dispensada do bloco K.' };
	const c = String(cnae ?? '').replace(/\D/g, '');
	if (!c || /^0+$/.test(c)) return { leiaute: null, texto: 'A empresa está sem CNAE no cadastro: confirme a obrigação com o contador.' };
	if (CNAE_COMPLETO.some((d) => c.startsWith(d))) return { leiaute: 'COMPLETO', texto: `Pelo CNAE ${cnae}, a indústria informa também a produção (leiaute completo ou simplificado).` };
	const grupo = Number(c.slice(0, 3));
	if ((grupo >= 100 && grupo < 330) || (grupo >= 462 && grupo <= 469)) return { leiaute: 'SALDOS', texto: `Pelo CNAE ${cnae}, a empresa informa só os saldos de estoque.` };
	return { leiaute: 'NAO_GERA', texto: `O CNAE ${cnae} não está entre os obrigados ao bloco K. A empresa equiparada a industrial informa os saldos: confirme com o contador.` };
}

module.exports = { n, r3, TIPOS_ESTOQUE, IND_EST, donoPeloCfop, separarTerceiros, montarSaldos, compararSaldos, sugerirLeiaute, chave };
