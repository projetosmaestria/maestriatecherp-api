import java.io.File;
import java.awt.image.BufferedImage;
import javax.imageio.ImageIO;

import com.google.zxing.*;
import com.google.zxing.client.j2se.BufferedImageLuminanceSource;
import com.google.zxing.common.HybridBinarizer;

public class DecodeBarcode {
    public static void main(String[] args) {
        if (args.length < 1) {
            System.err.println("Uso: java DecodeBarcode <imagem>");
            System.exit(1);
        }

        try {
            File file = new File(args[0]);
            BufferedImage image = ImageIO.read(file);

            if (image == null) {
                System.err.println("Erro ao carregar a imagem.");
                System.exit(1);
            }

            LuminanceSource source = new BufferedImageLuminanceSource(image);
            BinaryBitmap bitmap = new BinaryBitmap(new HybridBinarizer(source));

            Result result = new MultiFormatReader().decode(bitmap);

            System.out.println("Código detectado: " + result.getText());

        } catch (NotFoundException e) {
            System.out.println("Nenhum código de barras encontrado na imagem.");
        } catch (Exception e) {
            System.err.println("Erro: " + e.getMessage());
            e.printStackTrace();
        }
    }
}
