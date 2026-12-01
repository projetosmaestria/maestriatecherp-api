const Op = require('sequelize').Op;
const FotosSeparacao = require('../../models/vendas/fotos_separacao');
const helper = require('../../utils/helper.util');
const Parametros = require('../../models/parametro/parametros');
const fs = require('fs').promises;
const path = require('path');

async function obterCaminhoBaseFotos() {
    const parametro = await Parametros.findOne({
        attributes: ['FOTOS'],
        raw: true
    });

    if (!parametro || !parametro.FOTOS) {
        throw new Error('Coluna "FOTOS" não encontrada ou sem valor definido em parâmetros.');
    }

    let caminhoBase;
    if (Buffer.isBuffer(parametro.FOTOS)) {
        caminhoBase = parametro.FOTOS.toString('utf8');
    } else {
        caminhoBase = parametro.FOTOS;
    }

    return caminhoBase.replace(/\0/g, '').trim();
}

async function salvarImagemNoSistema(imagemBase64, nomeArquivo) {
    try {
        const caminhoBase = await obterCaminhoBaseFotos();

        try {
            await fs.access(caminhoBase);
        } catch {
            await fs.mkdir(caminhoBase, { recursive: true });
        }

        const caminhoCompleto = path.join(caminhoBase, nomeArquivo);
        const base64Data = imagemBase64.replace(/^data:image\/\w+;base64,/, '');
        const imageBuffer = Buffer.from(base64Data, 'base64');

        await fs.writeFile(caminhoCompleto, imageBuffer);
        return caminhoCompleto;
    } catch (error) {
        console.error('Erro ao salvar imagem de separação no disco:', error);
        throw error;
    }
}

async function buscarImagemBase64(nomeArquivo) {
    try {
        const caminhoBase = await obterCaminhoBaseFotos();
        const caminhoImagem = path.join(caminhoBase, nomeArquivo);

        await fs.access(caminhoImagem);
        const imagemBuffer = await fs.readFile(caminhoImagem);

        const extensao = path.extname(nomeArquivo).toLowerCase();
        const tiposMime = {
            '.jpg': 'image/jpeg',
            '.jpeg': 'image/jpeg',
            '.png': 'image/png',
            '.gif': 'image/gif',
            '.bmp': 'image/bmp',
            '.webp': 'image/webp'
        };

        const tipoMime = tiposMime[extensao] || 'image/jpeg';
        const base64 = imagemBuffer.toString('base64');
        return `data:${tipoMime};base64,${base64}`;
    } catch (error) {
        console.error('Erro ao buscar imagem de separação:', error);
        throw error;
    }
}

module.exports.list = async function (req, res) {
    try {
        const orcamentoId = req.query.orcamento_id ? helper.verificarDecodificarPk(req.query.orcamento_id) : null;
        const sequencia = req.query.sequencia !== undefined ? parseInt(req.query.sequencia, 10) : null;
        const movimentoId = req.query.movimento_pro_orca_id ? parseInt(req.query.movimento_pro_orca_id, 10) : null;

        // Só fotos de pedido de venda: as da conferência do recebimento (compra) têm rota própria
        let where = { tipo_pedido: 'V' };
        if (orcamentoId) where.orcamento_id = orcamentoId;
        if (sequencia !== null && !isNaN(sequencia)) where.sequencia = sequencia;
        if (movimentoId) where.movimento_pro_orca_id = movimentoId;

        const fotos = await FotosSeparacao.findAll({
            where: where,
            order: [['codigo', 'DESC']]
        });

        const fotosComBase64 = [];
        for (let i = 0; i < fotos.length; i++) {
            const foto = fotos[i];
            try {
                const base64 = await buscarImagemBase64(foto.nome_arquivo);
                fotosComBase64.push({
                    ...foto.toJSON(),
                    imagem_base64: base64
                });
            } catch (err) {
                fotosComBase64.push({
                    ...foto.toJSON(),
                    imagem_base64: null,
                    erro_imagem: err.message
                });
            }
        }

        return res.json({
            success: true,
            data: fotosComBase64,
            total: fotosComBase64.length
        });
    } catch (error) {
        console.error("Erro ao listar fotos da separação:", error);
        return res.status(500).json({
            success: false,
            message: "Erro ao listar fotos da separação",
            error: error.message
        });
    }
};

module.exports.create = async function (req, res) {
    try {
        if (!Array.isArray(req.body)) {
            const { imagem_base64, nome_arquivo, orcamento_id, sequencia, movimento_pro_orca_id } = req.body;

            let caminhoArquivo = null;
            if (imagem_base64 && nome_arquivo) {
                caminhoArquivo = await salvarImagemNoSistema(imagem_base64, nome_arquivo);
            }

            const dadosFoto = {
                orcamento_id: helper.verificarDecodificarPk(orcamento_id),
                sequencia: parseInt(sequencia || 0, 10),
                movimento_pro_orca_id: parseInt(movimento_pro_orca_id || 0, 10),
                tipo_pedido: 'V',
                nome_arquivo,
                caminho_arquivo: caminhoArquivo
            };

            const fotoCriada = await FotosSeparacao.create(dadosFoto);

            return res.status(201).json({
                success: true,
                data: fotoCriada,
                message: "Foto gravada com sucesso"
            });
        } else {
            const created = [];
            const errors = [];

            for (const item of req.body) {
                try {
                    const { imagem_base64, nome_arquivo, orcamento_id, sequencia, movimento_pro_orca_id } = item;

                    let caminhoArquivo = null;
                    if (imagem_base64 && nome_arquivo) {
                        caminhoArquivo = await salvarImagemNoSistema(imagem_base64, nome_arquivo);
                    }

                    const dadosFoto = {
                        orcamento_id: helper.verificarDecodificarPk(orcamento_id),
                        sequencia: parseInt(sequencia || 0, 10),
                        movimento_pro_orca_id: parseInt(movimento_pro_orca_id || 0, 10),
                        tipo_pedido: 'V',
                        nome_arquivo,
                        caminho_arquivo: caminhoArquivo
                    };

                    const fotoCriada = await FotosSeparacao.create(dadosFoto);
                    created.push(fotoCriada);
                } catch (err) {
                    errors.push({ item, error: err.message });
                }
            }

            return res.status(201).json({
                success: true,
                data: created,
                errors: errors,
                message: `${created.length} foto(s) gravada(s) com sucesso, ${errors.length} erro(s)`
            });
        }
    } catch (error) {
        console.error("Erro ao salvar foto de separação:", error);
        return res.status(500).json({
            success: false,
            message: "Erro ao salvar foto de separação",
            error: error.message
        });
    }
};

module.exports.delete = async function (req, res) {
    try {
        const id = req.params.id;
        const list_ids = id.split(',').map(v => helper.verificarDecodificarPk(v));

        const fotos = await FotosSeparacao.findAll({
            where: { codigo: { [Op.in]: list_ids } }
        });

        for (const foto of fotos) {
            if (foto.caminho_arquivo) {
                try {
                    await fs.unlink(foto.caminho_arquivo);
                } catch (err) {
                    console.warn(`Não foi possível remover arquivo da foto: ${foto.caminho_arquivo}`, err.message);
                }
            }
        }

        const num = await FotosSeparacao.destroy({
            where: { codigo: { [Op.in]: list_ids } }
        });

        return res.json({
            success: true,
            message: `${num} foto(s) removida(s) com sucesso.`
        });
    } catch (error) {
        console.error("Erro ao deletar foto de separação:", error);
        return res.status(500).json({
            success: false,
            message: "Erro ao deletar foto de separação",
            error: error.message
        });
    }
};

// Gravação e leitura do arquivo da foto, usadas também pela conferência do recebimento (compra)
module.exports.salvarImagemNoSistema = salvarImagemNoSistema;
module.exports.buscarImagemBase64 = buscarImagemBase64;
